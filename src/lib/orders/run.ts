import "server-only";
import { generateText } from "ai";
import { db } from "@/lib/db/supabase";
import { fastModel, MODEL_IDS } from "@/lib/ai/models";
import { logUsage } from "@/lib/ai/usage";
import { checkOrder, parseRule, type CheckResult, type RuleRef } from "./checker";
import { findOrderItems, getOrder, listOrders, previousOrder } from "./source";
import type { NormalizedOrder } from "./checker";

/**
 * The min/max limits already stored in the CRM's measurement_points table.
 * They become range rules on the order's final measurement for that point.
 */
async function crmRangeRules(): Promise<RuleRef[]> {
  if (process.env.ORDERS_SOURCE === "sample" || process.env.USE_CRM_RANGES === "false") return [];
  const { data, error } = await db()
    .from("measurement_points")
    .select("code, label_en, min_in, max_in")
    .or("min_in.not.is.null,max_in.not.is.null");
  if (error) return []; // the CRM table is optional
  return (data ?? []).map((p) => ({
    id: `crm:${p.code}`,
    title: `CRM range: ${p.label_en ?? p.code}`,
    rule: {
      type: "range" as const,
      field: String(p.code),
      min: p.min_in === null ? undefined : Number(p.min_in),
      max: p.max_in === null ? undefined : Number(p.max_in),
    },
  }));
}

/** Measurement code → name ("CH" → "Chest") from the CRM, for readable messages. */
async function pointLabels(): Promise<Record<string, string>> {
  if (process.env.ORDERS_SOURCE === "sample") return {};
  const { data, error } = await db().from("measurement_points").select("code, label_en");
  if (error) return {};
  return Object.fromEntries((data ?? []).filter((p) => p.label_en).map((p) => [String(p.code), String(p.label_en)]));
}

/** John's approved rules from Knowledge, plus the CRM's measurement ranges. */
export async function loadRules(): Promise<RuleRef[]> {
  const { data, error } = await db()
    .from("ai_knowledge_items")
    .select("id, title, rule")
    .eq("status", "approved")
    .not("rule", "is", null);
  if (error) throw new Error(error.message);
  const johns = (data ?? [])
    .map((r) => ({ id: r.id as string, title: r.title as string, rule: parseRule(r.rule) }))
    .filter((r): r is RuleRef => r.rule !== null);
  return [...johns, ...(await crmRangeRules())];
}

async function explain(order: NormalizedOrder, res: CheckResult): Promise<string | null> {
  if (res.result === "pass") return null;
  // Only the garment and the flagged numbers go to the model: no customer identity.
  const { text, usage } = await generateText({
    model: fastModel(),
    instructions:
      "You are JohnsAI, reviewing a made-to-measure order for John's tailoring business before it goes to the factory. " +
      "Explain the flags below in 2-4 short plain sentences for the order desk: what looks wrong and what to verify with the customer or John. " +
      "Do not invent measurements or rules. Do not say the order is fine.",
    prompt: JSON.stringify({ garment: order.garment, result: res.result, flags: res.flags }),
  });
  await logUsage("anthropic", MODEL_IDS.claudeFast, "order-explain", usage.inputTokens ?? 0, usage.outputTokens ?? 0);
  return text.trim();
}

export async function runCheck(orderRef: string, opts: { explain?: boolean } = {}) {
  const order = await getOrder(orderRef);
  if (!order) throw new Error(`Order ${orderRef} not found`);
  const rules = await loadRules();
  const prev = await previousOrder(order);
  const res = checkOrder(order, rules, prev, await pointLabels());
  const explanation = opts.explain === false ? null : await explain(order, res);
  await db().from("ai_order_checks").insert({
    order_ref: order.orderRef,
    result: res.result,
    flags: res.flags,
    explanation,
    mode: "shadow",
  });
  return { order, previous: prev, ...res, explanation };
}

/** Checks every item of an order ("SO-1234") or a single item ("SO-1234 / 2"). */
export async function runChecksFor(ref: string) {
  const items = await findOrderItems(ref);
  if (!items.length) throw new Error(`Order ${ref} not found`);
  const out = [];
  for (const it of items) out.push(await runCheck(it.orderRef));
  return out;
}

export async function runBatch(limit = 20) {
  const orders = await listOrders(limit);
  const out = [];
  for (const o of orders) out.push(await runCheck(o.orderRef));
  return out;
}

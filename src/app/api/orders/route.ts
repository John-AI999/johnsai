import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { listOrders } from "@/lib/orders/source";
import { loadRules } from "@/lib/orders/run";

/** Recent orders (read-only) with their latest check result, plus the active rules. */
export const GET = guarded(async (req) => {
  const limit = Math.min(Number(new URL(req.url).searchParams.get("limit") ?? 30), 200);
  const [orders, rules] = await Promise.all([listOrders(limit), loadRules()]);
  const refs = orders.map((o) => o.orderRef);
  const { data: checks } = refs.length
    ? await db()
        .from("ai_order_checks")
        .select("order_ref, result, flags, explanation, run_at")
        .in("order_ref", refs)
        .order("run_at", { ascending: false })
    : { data: [] };
  const latest = new Map<string, unknown>();
  for (const c of checks ?? []) if (!latest.has(c.order_ref)) latest.set(c.order_ref, c);
  return Response.json({
    rules: rules.map((r) => ({ id: r.id, title: r.title, rule: r.rule })),
    orders: orders.map((o) => ({ ...o, lastCheck: latest.get(o.orderRef) ?? null })),
  });
});

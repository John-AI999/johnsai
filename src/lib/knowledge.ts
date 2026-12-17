import "server-only";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import { embedText, toPgVector } from "@/lib/ai/embeddings";
import { parseRule } from "@/lib/orders/checker";
import { fingerprint } from "@/lib/memory/text";

export const CATEGORIES = [
  "business", "role", "decision", "tailoring", "operations",
  "people", "problem", "communication", "rule", "other",
  "technical", "preference", "principle", "instruction", "correction", "feedback", "reasoning",
] as const;
export const STATUSES = ["draft", "approved", "rejected", "retired"] as const;

export const ItemInput = z.object({
  category: z.enum(CATEGORIES),
  title: z.string().min(1).max(160),
  content: z.string().min(1),
  quote: z.string().nullish(),
  rule: z.unknown().nullish(),
  source: z
    .enum(["manual", "import_chatgpt", "import_claude", "import_grok", "memory_dump", "interview", "conversation", "correction", "clarification"])
    .default("manual"),
  source_ref: z.string().nullish(),
  source_date: z.string().nullish(),
  confidence: z.enum(["normal", "unsure"]).default("normal"),
  status: z.enum(STATUSES).default("draft"),
  importance: z.enum(["normal", "important"]).optional(),
});

export function cleanRule(raw: unknown) {
  if (raw === null || raw === undefined || raw === "") return null;
  const r = parseRule(typeof raw === "string" ? JSON.parse(raw) : raw);
  if (!r) throw new Error("The rule is not valid. See the rule formats on the Knowledge page.");
  return r;
}

/** Every item is embedded: approved ones for answers, drafts for spotting duplicates. */
async function embeddingFor(title: string, content: string, quote?: string | null) {
  return toPgVector(await embedText(`${title}\n${content}${quote ? `\n"${quote}"` : ""}`));
}

export async function createItem(input: z.infer<typeof ItemInput>) {
  const rule = cleanRule(input.rule);
  const row: Record<string, unknown> = { ...input, rule, fingerprint: fingerprint(input.content) };
  if (input.status === "approved") row.approved_at = new Date().toISOString();
  if (input.status !== "rejected") row.embedding = await embeddingFor(input.title, input.content, input.quote);
  let { data, error } = await db().from("ai_knowledge_items").insert(row).select("id").single();
  if (error && /fingerprint|importance/.test(error.message)) {
    // Database without migration 0007: save without the new columns.
    delete row.fingerprint;
    delete row.importance;
    ({ data, error } = await db().from("ai_knowledge_items").insert(row).select("id").single());
  }
  if (error || !data) throw new Error(error?.message ?? "Could not save");
  return data.id as string;
}

export async function updateItem(id: string, patch: Partial<z.infer<typeof ItemInput>>) {
  const { data: cur, error: e1 } = await db().from("ai_knowledge_items").select("*").eq("id", id).single();
  if (e1 || !cur) throw new Error("Item not found");
  const next = { ...cur, ...patch };
  const row: Record<string, unknown> = { ...patch, updated_at: new Date().toISOString() };
  if ("rule" in patch) row.rule = cleanRule(patch.rule);

  const contentChanged = ["title", "content", "quote", "rule"].some((k) => k in patch);
  if (contentChanged) row.version = (cur.version as number) + 1;

  if (contentChanged && "fingerprint" in cur) row.fingerprint = fingerprint(next.content);
  if (next.status === "approved" && cur.status !== "approved") row.approved_at = new Date().toISOString();
  if (next.status === "rejected") row.embedding = null;
  else if (contentChanged || !cur.embedding) row.embedding = await embeddingFor(next.title, next.content, next.quote);
  if (next.status === "retired" && cur.status !== "retired" && "valid_to" in cur) row.valid_to = new Date().toISOString();

  const { error } = await db().from("ai_knowledge_items").update(row).eq("id", id);
  if (error) throw new Error(error.message);

  // Undo: an approved replacement that is rejected or retired gives the old version back.
  if (cur.status === "approved" && next.status !== "approved" && cur.supersedes) {
    await db()
      .from("ai_knowledge_items")
      .update({ status: "approved", superseded_by: null, valid_to: null, updated_at: new Date().toISOString() })
      .eq("id", cur.supersedes)
      .eq("status", "retired")
      .eq("superseded_by", id);
  }

  // Approving an update retires the version it replaces, so only the current one is used.
  if (next.status === "approved" && cur.status !== "approved" && cur.supersedes) {
    await db()
      .from("ai_knowledge_items")
      .update({ status: "retired", superseded_by: id, valid_to: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", cur.supersedes)
      .in("status", ["approved", "draft"]);
  }
}

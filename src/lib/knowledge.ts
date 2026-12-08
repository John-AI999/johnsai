import "server-only";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import { embedText, toPgVector } from "@/lib/ai/embeddings";
import { parseRule } from "@/lib/orders/checker";

export const CATEGORIES = [
  "business", "role", "decision", "tailoring", "operations",
  "people", "problem", "communication", "rule", "other",
] as const;
export const STATUSES = ["draft", "approved", "rejected", "retired"] as const;

export const ItemInput = z.object({
  category: z.enum(CATEGORIES),
  title: z.string().min(1).max(160),
  content: z.string().min(1),
  quote: z.string().nullish(),
  rule: z.unknown().nullish(),
  source: z
    .enum(["manual", "import_chatgpt", "import_claude", "import_grok", "memory_dump", "interview"])
    .default("manual"),
  source_ref: z.string().nullish(),
  source_date: z.string().nullish(),
  confidence: z.enum(["normal", "unsure"]).default("normal"),
  status: z.enum(STATUSES).default("draft"),
});

export function cleanRule(raw: unknown) {
  if (raw === null || raw === undefined || raw === "") return null;
  const r = parseRule(typeof raw === "string" ? JSON.parse(raw) : raw);
  if (!r) throw new Error("The rule is not valid. See the rule formats on the Knowledge page.");
  return r;
}

/** Approved items are embedded so chat search can find them. */
async function embeddingFor(title: string, content: string, quote?: string | null) {
  return toPgVector(await embedText(`${title}\n${content}${quote ? `\n"${quote}"` : ""}`));
}

export async function createItem(input: z.infer<typeof ItemInput>) {
  const rule = cleanRule(input.rule);
  const row: Record<string, unknown> = { ...input, rule };
  if (input.status === "approved") {
    row.approved_at = new Date().toISOString();
    row.embedding = await embeddingFor(input.title, input.content, input.quote);
  }
  const { data, error } = await db().from("ai_knowledge_items").insert(row).select("id").single();
  if (error) throw new Error(error.message);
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

  if (next.status === "approved") {
    if (cur.status !== "approved") row.approved_at = new Date().toISOString();
    if (cur.status !== "approved" || contentChanged) row.embedding = await embeddingFor(next.title, next.content, next.quote);
  } else {
    row.embedding = null; // only approved knowledge is searchable
  }
  const { error } = await db().from("ai_knowledge_items").update(row).eq("id", id);
  if (error) throw new Error(error.message);
}

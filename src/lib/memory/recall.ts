import "server-only";
import { db } from "@/lib/db/supabase";
import { embedText, toPgVector } from "@/lib/ai/embeddings";
import { formatMemory, sourceLine, type MemoryItem } from "./text";

/*
 * Retrieval (RAG): before any model answers, the most relevant approved
 * knowledge is looked up and handed to it with its source. The same block
 * goes to Claude, GPT and Grok, so memory is shared across models.
 */

const MIN = Number(process.env.MEMORY_MIN_SIMILARITY ?? 0.3);
const TZ = process.env.APP_TIMEZONE ?? "Asia/Kolkata";

export interface Recalled {
  /** Text block for the model instructions ("" when nothing relevant). */
  block: string;
  items: { ref: string; id: string; title: string; source: string }[];
}

export async function recall(query: string, count = 8): Promise<Recalled> {
  const q = query.trim();
  if (!q) return { block: "", items: [] };
  let data: MemoryItem[] | null = null;
  try {
    const res = await db().rpc("ai_match_knowledge", { query_embedding: toPgVector(await embedText(q.slice(0, 4000))), match_count: count });
    if (res.error) throw new Error(res.error.message);
    data = res.data as MemoryItem[];
  } catch (e) {
    console.error("memory recall failed:", e instanceof Error ? e.message : e);
    return { block: "", items: [] };
  }
  const items = (data ?? []).filter((d) => (d.similarity ?? 0) >= MIN);
  if (!items.length) return { block: "", items: [] };

  // Remember what was used (for review and recall tests). Best effort.
  const ids = items.map((i) => i.id);
  void db()
    .rpc("ai_touch_knowledge", { ids })
    .then(({ error }) => error && console.error("touch knowledge:", error.message));

  return {
    block: formatMemory(items, TZ),
    items: items.map((it, i) => ({ ref: `K${i + 1}`, id: it.id, title: it.title, source: sourceLine(it, TZ) })),
  };
}

/** Text for the "Relevant memory" part of the instructions. */
export function memoryInstructions(r: Recalled): string {
  if (!r.block)
    return `\n\nRelevant memory: nothing in John's approved memory matches this message. If the answer depends on John's own rules, preferences or decisions, say you don't have that yet and ask him; do not guess.`;
  return `\n\nRelevant memory (what John has taught; current versions only; cite as [K1] etc.):\n${r.block}`;
}

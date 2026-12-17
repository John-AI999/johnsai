import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";

/** Drafts learned from one conversation (shown under the reply for one-tap approval). */
export const GET = guarded(async (req) => {
  const url = new URL(req.url);
  const conversation = url.searchParams.get("conversation");
  if (!conversation) return Response.json({ error: "conversation required" }, { status: 400 });
  const { data, error } = await db()
    .from("ai_knowledge_items")
    .select("id, category, title, content, quote, status, importance, supersedes, conflict_note, created_at")
    .eq("conversation_id", conversation)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) return Response.json({ items: [], error: error.message });
  const prevIds = (data ?? []).map((d) => d.supersedes).filter(Boolean) as string[];
  const { data: prev } = prevIds.length
    ? await db().from("ai_knowledge_items").select("id, title, content").in("id", prevIds)
    : { data: [] as { id: string; title: string; content: string }[] };
  const byId = new Map((prev ?? []).map((p) => [p.id, p]));
  const { data: runs } = await db()
    .from("ai_memory_runs")
    .select("finished_at, error")
    .eq("conversation_id", conversation)
    .order("started_at", { ascending: false })
    .limit(1);
  return Response.json({
    items: (data ?? []).map((d) => ({ ...d, replaces: d.supersedes ? (byId.get(d.supersedes) ?? null) : null })),
    lastRun: runs?.[0] ?? null,
  });
});

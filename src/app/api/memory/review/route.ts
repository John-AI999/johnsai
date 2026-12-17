import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";

/** Everything waiting for John: learned drafts, open questions, recent recall tests. */
export const GET = guarded(async () => {
  const [drafts, questions, tests, runs] = await Promise.all([
    db()
      .from("ai_knowledge_items")
      .select("id, category, title, content, quote, source, source_ref, source_at, conversation_id, importance, supersedes, conflict_note, created_at")
      .eq("status", "draft")
      .order("created_at", { ascending: false })
      .limit(200),
    db().from("ai_clarifications").select("id, question, reason, kind, item_ids, created_at").eq("status", "open").order("created_at", { ascending: false }).limit(50),
    db().from("ai_memory_tests").select("id, item_id, question, expected, answer, passed, notes, run_at").order("run_at", { ascending: false }).limit(20),
    db().from("ai_memory_runs").select("kind, started_at, finished_at, stats, error").eq("kind", "daily").order("started_at", { ascending: false }).limit(1),
  ]);
  if (drafts.error) return Response.json({ error: drafts.error.message.includes("supersedes") ? "Run supabase/migrations/0007_memory.sql first." : drafts.error.message }, { status: 500 });

  const refIds = [...new Set([...(drafts.data ?? []).map((d) => d.supersedes), ...(tests.data ?? []).map((t) => t.item_id), ...(questions.data ?? []).flatMap((q) => q.item_ids)].filter(Boolean))] as string[];
  const { data: refs } = refIds.length ? await db().from("ai_knowledge_items").select("id, title, content, status").in("id", refIds) : { data: [] };
  return Response.json({
    drafts: drafts.data ?? [],
    questions: questions.data ?? [],
    tests: tests.data ?? [],
    lastDaily: runs.data?.[0] ?? null,
    refs: Object.fromEntries((refs ?? []).map((r) => [r.id, r])),
  });
});

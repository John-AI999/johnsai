import { guarded } from "@/lib/api";
import { overview } from "@/lib/memory/interview";

/** Teach JohnsAI: open questions, recent answers, progress per topic. */
export const GET = guarded(async () => {
  try {
    return Response.json(await overview());
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: /ai_interview/.test(msg) ? "Run supabase/migrations/0009_interview.sql first." : msg }, { status: 500 });
  }
});

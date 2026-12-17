import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { answerQuestion } from "@/lib/memory/interview";

export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

const Body = z.object({
  answer: z.string().max(6000).optional(),
  mode: z.enum(["text", "voice"]).default("text"),
  skip: z.boolean().optional(),
  later: z.boolean().optional(),
});

/** Answer, skip ("not relevant") or ask later (tomorrow). */
export const POST = guarded<Ctx>(async (req, _email, { params }) => {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Invalid" }, { status: 400 });
  const d = parsed.data;
  if (d.skip) {
    await db().from("ai_interview_questions").update({ status: "skipped" }).eq("id", id);
    return Response.json({ ok: true });
  }
  if (d.later) {
    await db().from("ai_interview_questions").update({ status: "later", ask_after: new Date(Date.now() + 20 * 3600e3).toISOString() }).eq("id", id);
    return Response.json({ ok: true });
  }
  const answer = d.answer?.trim();
  if (!answer) return Response.json({ error: "Write or say an answer" }, { status: 400 });
  return Response.json({ ok: true, ...(await answerQuestion(id, answer, d.mode)) });
});

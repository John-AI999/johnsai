import { z } from "zod";
import { guarded } from "@/lib/api";
import { generateQuestions } from "@/lib/memory/interview";
import { TOPICS, type TopicId } from "@/lib/memory/topics";

export const maxDuration = 60;

/** New questions now (optionally about one topic). */
export const POST = guarded(async (req) => {
  const parsed = z
    .object({ topic: z.enum(TOPICS.map((t) => t.id) as [TopicId, ...TopicId[]]).optional(), count: z.number().int().min(1).max(8).optional() })
    .safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Invalid" }, { status: 400 });
  return Response.json(await generateQuestions(parsed.data));
});

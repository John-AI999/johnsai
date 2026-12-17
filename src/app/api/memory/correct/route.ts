import { z } from "zod";
import { guarded } from "@/lib/api";
import { learnFromCorrection } from "@/lib/memory/learn";

export const maxDuration = 60;

const Body = z.object({ conversationId: z.string().uuid(), messageId: z.string().min(1), note: z.string().min(2).max(4000) });

/** "Correct" on a reply: John says what was wrong; the corrected knowledge is saved for approval. */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Say what was wrong" }, { status: 400 });
  const { conversationId, messageId, note } = parsed.data;
  return Response.json(await learnFromCorrection(conversationId, messageId, note));
});

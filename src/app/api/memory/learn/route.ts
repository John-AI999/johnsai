import { z } from "zod";
import { guarded } from "@/lib/api";
import { learnFromConversation } from "@/lib/memory/learn";

export const maxDuration = 60;

/** Learn from a conversation now (normally runs by itself after every reply). */
export const POST = guarded(async (req) => {
  const parsed = z.object({ conversationId: z.string().uuid() }).safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "conversationId required" }, { status: 400 });
  return Response.json(await learnFromConversation(parsed.data.conversationId));
});

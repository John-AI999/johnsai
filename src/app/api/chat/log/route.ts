import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";

const Body = z.object({
  conversationId: z.string().uuid().optional(),
  runId: z.string().uuid().optional(),
  message: z.string().max(2000),
  stage: z.string().max(60).optional(),
  online: z.boolean().optional(),
  visibility: z.string().max(20).optional(),
});

/** What the browser saw when a reply broke (for diagnosing mobile issues). */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ ok: false }, { status: 400 });
  const d = parsed.data;
  await db().from("ai_client_errors").insert({
    conversation_id: d.conversationId ?? null,
    run_id: d.runId ?? null,
    message: d.message,
    stage: d.stage ?? null,
    online: d.online ?? null,
    visibility: d.visibility ?? null,
    user_agent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
  });
  return Response.json({ ok: true });
});

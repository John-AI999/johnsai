import { guarded } from "@/lib/api";
import { lastRunFor } from "@/lib/chat/runs";
import { settleStaleRun } from "@/lib/chat/recover";

type Ctx = { params: Promise<{ id: string }> };

/** Is a reply still running for this chat, and how did the last one end? */
export const GET = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const running = await settleStaleRun(id);
  const last = await lastRunFor(id);
  return Response.json({
    running: Boolean(running),
    last: last
      ? { id: last.id, status: last.status, stage: last.stage, model: last.model, error: last.error, userMessageId: last.user_message_id, assistantMessageId: last.assistant_message_id }
      : null,
  });
});

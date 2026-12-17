import { UI_MESSAGE_STREAM_HEADERS } from "ai";
import { guarded } from "@/lib/api";
import { replay } from "@/lib/chat/live";
import { settleStaleRun } from "@/lib/chat/recover";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Reconnect to a reply that is still being written (page reopened, phone
 * unlocked, network back). Full replay, then live. 204 when nothing is running.
 */
export const GET = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const runId = await settleStaleRun(id);
  const s = runId ? replay(runId) : null;
  if (!runId || !s) return new Response(null, { status: 204 });
  return new Response(s.pipeThrough(new TextEncoderStream()), { headers: { ...UI_MESSAGE_STREAM_HEADERS, "x-request-id": runId } });
});

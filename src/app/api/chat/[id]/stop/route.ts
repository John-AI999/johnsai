import { guarded } from "@/lib/api";
import { stopLive } from "@/lib/chat/live";
import { activeRunId } from "@/lib/chat/runs";

type Ctx = { params: Promise<{ id: string }> };

/** The Stop button: ends the reply on the server (what was written so far is kept). */
export const POST = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const runId = await activeRunId(id);
  if (runId) stopLive(runId);
  return Response.json({ ok: true, stopped: runId });
});

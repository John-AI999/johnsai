import "server-only";
import type { UIMessage } from "ai";
import { db } from "@/lib/db/supabase";
import { loadMessages, saveMessages } from "@/lib/db/chats";
import { activeRunId, finishRun, runById } from "./runs";
import { isLive } from "./live";

/**
 * A run marked active but no longer live (the server restarted mid-reply):
 * keep what was written so far as the reply, mark it interrupted, clear it.
 */
export async function settleStaleRun(conversationId: string): Promise<string | null> {
  const runId = await activeRunId(conversationId);
  if (!runId) return null;
  if (isLive(runId)) return runId;
  const run = await runById(runId);
  if (run?.status === "running") {
    if (run.partial_text?.trim()) {
      const msgs = await loadMessages(conversationId);
      const id = `msg-partial-${runId.slice(0, 8)}`;
      if (!msgs.some((m) => m.id === id)) {
        const reply: UIMessage = {
          id,
          role: "assistant",
          parts: [{ type: "text", text: `${run.partial_text}\n\n_(This reply was interrupted. Ask again to continue.)_` }],
          metadata: { model: run.model, requestId: runId },
        };
        await saveMessages(conversationId, [...msgs, reply], run.model ?? undefined);
      }
    }
    await finishRun(runId, conversationId, { status: "interrupted", error: "Server restarted during the reply", stage: run.stage });
  } else {
    await db().from("ai_conversations").update({ active_run_id: null }).eq("id", conversationId).eq("active_run_id", runId);
  }
  return null;
}

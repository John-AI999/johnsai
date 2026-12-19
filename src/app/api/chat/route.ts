import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  toUIMessageStream,
  UI_MESSAGE_STREAM_HEADERS,
  type UIMessage,
} from "ai";
import { z } from "zod";
import { AuthError, requireUser, unauthorized } from "@/lib/auth";
import { route } from "@/lib/ai/router";
import { withFallback } from "@/lib/ai/fallback";
import { toolsFor } from "@/lib/ai/tools";
import { systemInstructions, VOICE_INSTRUCTIONS } from "@/lib/ai/prompt";
import { logUsage } from "@/lib/ai/usage";
import { ensureConversation, loadMessages, saveMessages } from "@/lib/db/chats";
import { memoryInstructions, recall } from "@/lib/memory/recall";
import { learnFromConversation } from "@/lib/memory/learn";
import { createRun, finishRun, latestRun, shortError, updateRun } from "@/lib/chat/runs";
import { createLive, isLive, pump, replay } from "@/lib/chat/live";

export const maxDuration = 300;

const Body = z.object({
  id: z.string().uuid(),
  messages: z.array(z.any()).min(1),
  mode: z.enum(["auto", "claude", "gpt", "grok"]).default("auto"),
  fileIds: z.array(z.string()).optional(),
  trigger: z.string().optional(),
  /** Sent from Talk mode: use the faster model and a short spoken style. */
  voice: z.boolean().optional(),
});

function textOf(m: UIMessage): string {
  return m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();
}

function sseResponse(stream: ReadableStream<string>, runId: string) {
  return new Response(stream.pipeThrough(new TextEncoderStream()), {
    headers: { ...UI_MESSAGE_STREAM_HEADERS, "x-request-id": runId },
  });
}

/** A finished reply sent again (same message retried): no second generation. */
async function savedReply(conversationId: string, assistantId: string, runId: string) {
  const msgs = await loadMessages(conversationId);
  const saved = msgs.find((m) => m.id === assistantId);
  const text = saved ? textOf(saved) : "";
  const stream = createUIMessageStream({
    execute: ({ writer }) => {
      writer.write({ type: "start", messageId: assistantId, messageMetadata: saved?.metadata });
      writer.write({ type: "text-start", id: "saved" });
      writer.write({ type: "text-delta", id: "saved", delta: text });
      writer.write({ type: "text-end", id: "saved" });
      writer.write({ type: "finish", messageMetadata: saved?.metadata });
    },
  });
  return createUIMessageStreamResponse({ stream, headers: { "x-request-id": runId } });
}

/**
 * One chat turn. The reply is a server-side "run": it keeps going if the
 * phone disconnects, can be resumed from GET /api/chat/[id]/stream, and the
 * same user message never starts two replies (retries attach to the first).
 */
export async function POST(req: Request) {
  let email: string;
  try {
    email = await requireUser(req);
  } catch (e) {
    if (e instanceof AuthError) return unauthorized();
    throw e;
  }

  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { id, mode, fileIds } = parsed.data;
  const messages = parsed.data.messages as UIMessage[];
  const last = messages[messages.length - 1];
  if (last?.role !== "user") return Response.json({ error: "The last message must be John's" }, { status: 400 });
  const lastText = textOf(last);
  const regenerate = parsed.data.trigger === "regenerate-message";

  const voice = parsed.data.voice === true;

  // Everything that doesn't depend on each other happens at once (each is a
  // network round trip; done one after another they cost ~1–2 s per message).
  const userTexts = messages.filter((m) => m.role === "user").map(textOf);
  const query = lastText.split(/\s+/).length < 8 ? userTexts.slice(-2).join("\n") : lastText;
  const [prev, , memory, baseInstructions, modelMessages] = await Promise.all([
    latestRun(last.id),
    ensureConversation(id, email, lastText, mode, messages.length === 1),
    recall(query),
    systemInstructions(),
    convertToModelMessages(messages),
  ]);

  // Idempotency: this user message may already have a reply running or done.
  if (prev && !regenerate) {
    if (prev.status === "running" && isLive(prev.id)) {
      const s = replay(prev.id);
      if (s) return sseResponse(s, prev.id);
    }
    if (prev.status === "done" && prev.assistant_message_id) return savedReply(id, prev.assistant_message_id, prev.id);
  }
  if (prev?.status === "running" && !isLive(prev.id)) void updateRun(prev.id, { status: "interrupted", error: "Server restarted during the reply" });

  // The run id is made here so the reply can start at once; John's message and
  // the run record are written in the background (awaited before the reply is saved).
  const runId: string = crypto.randomUUID();
  const ref = runId;
  const abort = createLive(runId, id);
  const ready = (async () => {
    await saveMessages(id, messages); // John's message is never lost
    return createRun(id, last.id, (prev?.attempt ?? 0) + 1, runId);
  })().catch((e) => {
    console.error("chat run setup:", e instanceof Error ? e.message : e);
    return null;
  });
  const stage = (patch: Parameters<typeof updateRun>[1]) => void ready.then((r) => (r ? updateRun(runId, patch) : undefined));

  const decision = voice && mode === "auto" ? { primary: "claude" as const, fallbacks: ["gpt", "grok"] as ("gpt" | "grok")[], reason: "voice" } : route(mode, lastText, Boolean(fileIds?.length));
  const { model, answeredBy } = withFallback(decision.primary, decision.fallbacks, voice);
  const attached = fileIds?.length
    ? `\n\nJohn attached these files to this message (ids for the file tools): ${fileIds.join(", ")}. Use them to answer.`
    : "";
  stage({ stage: "model", provider: decision.primary, model: answeredBy.modelId });

  let failure: { stage: string; error: unknown } | null = null;
  const result = streamText({
    model,
    instructions: baseInstructions + memoryInstructions(memory) + attached + (voice ? VOICE_INSTRUCTIONS : ""),
    messages: modelMessages,
    tools: toolsFor(decision.primary, id),
    stopWhen: stepCountIs(12),
    abortSignal: abort.signal, // only the Stop button aborts; a lost connection does not
    onError: ({ error }) => {
      failure = { stage: "model", error };
      console.error(`chat run ${ref} failed (${answeredBy.modelId}):`, error instanceof Error ? error.message : error);
    },
    onFinish: async ({ totalUsage }) => {
      await logUsage(answeredBy.provider, answeredBy.modelId, "chat", totalUsage.inputTokens ?? 0, totalUsage.outputTokens ?? 0);
    },
  });

  const genId = createIdGenerator({ prefix: "msg", size: 16 });
  const metadata = () => ({
    model: answeredBy.modelId,
    provider: answeredBy.provider,
    fellBack: answeredBy.fellBack,
    reason: decision.reason,
    memory: memory.items.map(({ id: kid, title, source }) => ({ id: kid, title, source })),
    requestId: runId,
  });

  const ui = toUIMessageStream({
    stream: result.stream,
    originalMessages: messages,
    generateMessageId: genId,
    redactToolErrors: false,
    messageMetadata: ({ part }) => (part.type === "start" ? { requestId: runId } : part.type === "finish" ? metadata() : undefined),
    onError: (error) => {
      failure ??= { stage: "stream", error };
      return `Sorry — that reply failed: ${shortError(error)}. (Ref ${ref.slice(0, 8)})`;
    },
    // Save after every step (e.g. after a tool ran), so a long reply is never lost.
    onStepEnd: async ({ messages: all }) => {
      await ready;
      await saveMessages(id, all, answeredBy.modelId);
      stage({ stage: "tools" });
    },
    onEnd: async ({ messages: all, isAborted, responseMessage }) => {
      const hasRun = await ready;
      await saveMessages(id, all, answeredBy.modelId);
      const f = failure as { stage: string; error: unknown } | null;
      if (hasRun) await finishRun(runId, id, {
        status: isAborted ? "stopped" : f ? "error" : "done",
        stage: f ? f.stage : "done",
        provider: answeredBy.provider,
        model: answeredBy.modelId,
        assistant_message_id: responseMessage?.id ?? null,
        partial_text: null,
        error: f ? shortError(f.error) : null,
        error_detail: f
          ? { message: f.error instanceof Error ? f.error.message : String(f.error), fallbackErrors: answeredBy.errors, fellBack: answeredBy.fellBack }
          : answeredBy.errors.length
            ? { fallbackErrors: answeredBy.errors }
            : null,
      });
      // Learn from this turn in the background; John approves what it finds.
      if (!f) void learnFromConversation(id).catch((e) => console.error("memory learn:", e instanceof Error ? e.message : e));
    },
  });

  // Keep partial text in the database every few seconds (survives a server restart).
  let partial = "";
  let lastSave = 0;
  const onChunk = (chunk: string) => {
    const m = chunk.match(/^data: (.*)$/m);
    if (!m) return;
    try {
      const c = JSON.parse(m[1]);
      if (c.type === "text-delta") partial += c.delta ?? "";
    } catch {
      return;
    }
    if (Date.now() - lastSave > 3000) {
      lastSave = Date.now();
      stage({ partial_text: partial });
    }
  };

  return createUIMessageStreamResponse({
    stream: ui,
    headers: { "x-request-id": ref },
    // The server reads its own copy of the stream to the end, so the reply
    // finishes and is saved even when the phone goes away mid-answer.
    consumeSseStream: ({ stream }) => {
      void pump(runId, stream, onChunk).catch((e) => console.error("pump", e));
    },
  });
}

import {
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { z } from "zod";
import { AuthError, requireUser, unauthorized } from "@/lib/auth";
import { route } from "@/lib/ai/router";
import { withFallback } from "@/lib/ai/fallback";
import { toolsFor } from "@/lib/ai/tools";
import { systemInstructions } from "@/lib/ai/prompt";
import { logUsage } from "@/lib/ai/usage";
import { ensureConversation, saveMessages } from "@/lib/db/chats";
import { memoryInstructions, recall } from "@/lib/memory/recall";
import { learnFromConversation } from "@/lib/memory/learn";

export const maxDuration = 120;

const Body = z.object({
  id: z.string().uuid(),
  messages: z.array(z.any()).min(1),
  mode: z.enum(["auto", "claude", "gpt", "grok"]).default("auto"),
  fileIds: z.array(z.string()).optional(),
});

function textOf(m: UIMessage): string {
  return m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim();
}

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
  const lastText = textOf(last);
  await ensureConversation(id, email, lastText, mode);

  const decision = route(mode, lastText, Boolean(fileIds?.length));
  const { model, answeredBy } = withFallback(decision.primary, decision.fallbacks);

  const attached = fileIds?.length
    ? `\n\nJohn attached these files to this message (ids for the file tools): ${fileIds.join(", ")}. Use them to answer.`
    : "";

  // Shared memory: look up what John has taught that is relevant, whichever model answers.
  const userTexts = messages.filter((m) => m.role === "user").map(textOf);
  const query = lastText.split(/\s+/).length < 8 ? userTexts.slice(-2).join("\n") : lastText;
  const memory = await recall(query);

  const result = streamText({
    model,
    instructions: (await systemInstructions()) + memoryInstructions(memory) + attached,
    messages: await convertToModelMessages(messages),
    tools: toolsFor(decision.primary, id),
    stopWhen: stepCountIs(12),
    onFinish: async ({ totalUsage }) => {
      await logUsage(answeredBy.provider, answeredBy.modelId, "chat", totalUsage.inputTokens ?? 0, totalUsage.outputTokens ?? 0);
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      // Every assistant reply gets its own id, so saved chats keep their order.
      generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
      messageMetadata: ({ part }) => {
        if (part.type === "finish")
          return {
            model: answeredBy.modelId,
            provider: answeredBy.provider,
            fellBack: answeredBy.fellBack,
            reason: decision.reason,
            memory: memory.items.map(({ id, title, source }) => ({ id, title, source })),
          };
      },
      onEnd: async ({ messages: all }) => {
        await saveMessages(id, all, answeredBy.modelId);
        // Learn from this turn in the background; John approves what it finds.
        void learnFromConversation(id).catch((e) => console.error("memory learn:", e instanceof Error ? e.message : e));
      },
    }),
  });
}

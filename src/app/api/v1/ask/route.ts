import { generateText, stepCountIs } from "ai";
import { z } from "zod";
import { guarded } from "@/lib/api";
import { route } from "@/lib/ai/router";
import { withFallback } from "@/lib/ai/fallback";
import { toolsFor } from "@/lib/ai/tools";
import { systemInstructions } from "@/lib/ai/prompt";
import { logUsage } from "@/lib/ai/usage";
import { memoryInstructions, recall } from "@/lib/memory/recall";

export const maxDuration = 120;

const Body = z.object({
  question: z.string().min(1).max(20000),
  mode: z.enum(["auto", "claude", "gpt", "grok"]).default("auto"),
});

/**
 * Simple JSON endpoint for n8n and other automations:
 *   POST /api/v1/ask   Authorization: Bearer <JOHNSAI_API_KEY>
 *   { "question": "..." }  →  { "answer": "...", "model": "..." }
 * Same brain and read-only tools as the chat. Drafts knowledge only; never sends anything.
 */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Send { question }" }, { status: 400 });
  const decision = route(parsed.data.mode, parsed.data.question, false);
  const { model, answeredBy } = withFallback(decision.primary, decision.fallbacks);
  const memory = await recall(parsed.data.question);
  const { text, totalUsage } = await generateText({
    model,
    instructions: (await systemInstructions()) + memoryInstructions(memory),
    prompt: parsed.data.question,
    tools: toolsFor(decision.primary),
    stopWhen: stepCountIs(8),
  });
  await logUsage(answeredBy.provider, answeredBy.modelId, "api-ask", totalUsage.inputTokens ?? 0, totalUsage.outputTokens ?? 0);
  return Response.json({ answer: text, model: answeredBy.modelId, memory: memory.items });
});

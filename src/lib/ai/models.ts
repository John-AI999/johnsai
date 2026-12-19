import "server-only";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import { xai } from "@ai-sdk/xai";
import { wrapLanguageModel, type LanguageModel } from "ai";
import type { LanguageModelV4 } from "@ai-sdk/provider";

/**
 * Every model ID lives here and can be overridden from .env, so a new model
 * release is a config change, never a code change.
 */
export const MODEL_IDS = {
  claude: process.env.MODEL_CLAUDE ?? "claude-sonnet-5-5",
  claudeFast: process.env.MODEL_CLAUDE_FAST ?? "claude-haiku-5-5",
  gpt: process.env.MODEL_GPT ?? "gpt-6.2-sol",
  grok: process.env.MODEL_GROK ?? "grok-latest",
  embedding: process.env.MODEL_EMBEDDING ?? "text-embedding-3-small", // 1536 dims, matches the schema
  transcription: process.env.MODEL_TRANSCRIBE ?? "gpt-4o-transcribe",
  /** Talk mode: faster transcription for short spoken turns. */
  transcriptionFast: process.env.MODEL_TRANSCRIBE_FAST ?? "gpt-4o-mini-transcribe",
  /** Talk mode replies: a faster model per provider (empty = same as the main one). */
  gptFast: process.env.MODEL_GPT_FAST ?? "",
  grokFast: process.env.MODEL_GROK_FAST ?? "",
  speech: process.env.MODEL_TTS ?? "gpt-4o-mini-tts",
} as const;

export type Provider = "claude" | "gpt" | "grok";
export type ModelMode = "auto" | Provider;

export const PROVIDER_LABEL: Record<Provider, string> = {
  claude: "Claude",
  gpt: "GPT",
  grok: "Grok",
};

/** `fast` = the quicker model of that provider, used when John is talking. */
export function chatModel(p: Provider, fast = false): LanguageModel {
  const id = modelIdFor(p, fast);
  switch (p) {
    case "claude":
      return anthropic(id);
    case "gpt":
      return openai(id);
    case "grok":
      return xai.responses(id);
  }
}

/** A model whose calls go to `backup` if the first provider fails (outage, bad key). */
function resilient(primary: LanguageModel, backup: LanguageModel, label: string): LanguageModel {
  const b = backup as LanguageModelV4;
  return wrapLanguageModel({
    model: primary as LanguageModelV4,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: async ({ doGenerate, params }) => {
        try {
          return await doGenerate();
        } catch (e) {
          console.error(`${label} model failed, using GPT:`, e instanceof Error ? e.message : e);
          return b.doGenerate(params);
        }
      },
      wrapStream: async ({ doStream, params }) => {
        try {
          return await doStream();
        } catch {
          return b.doStream(params);
        }
      },
    },
  });
}

/**
 * Small, cheap model for background jobs: image descriptions, order explanations.
 * Claude first; if that call fails (outage, bad key), the same request goes to GPT.
 */
export function fastModel(): LanguageModel {
  return resilient(anthropic(MODEL_IDS.claudeFast), openai(MODEL_IDS.gpt), "fast");
}

/** Careful model for memory work (what John taught, contradictions, recall tests). */
export function memoryModel(): LanguageModel {
  const id = process.env.MODEL_MEMORY ?? MODEL_IDS.claude;
  return resilient(anthropic(id), openai(MODEL_IDS.gpt), "memory");
}

export function embeddingModel() {
  return openai.embeddingModel(MODEL_IDS.embedding);
}

export function transcriptionModel(fast = false) {
  return openai.transcription(fast ? MODEL_IDS.transcriptionFast : MODEL_IDS.transcription);
}

export function speechModel() {
  return openai.speech(MODEL_IDS.speech);
}

export function modelIdFor(p: Provider, fast = false): string {
  if (p === "claude") return fast ? MODEL_IDS.claudeFast : MODEL_IDS.claude;
  if (p === "gpt") return (fast && MODEL_IDS.gptFast) || MODEL_IDS.gpt;
  return (fast && MODEL_IDS.grokFast) || MODEL_IDS.grok;
}

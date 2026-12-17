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
  speech: process.env.MODEL_TTS ?? "gpt-4o-mini-tts",
} as const;

export type Provider = "claude" | "gpt" | "grok";
export type ModelMode = "auto" | Provider;

export const PROVIDER_LABEL: Record<Provider, string> = {
  claude: "Claude",
  gpt: "GPT",
  grok: "Grok",
};

export function chatModel(p: Provider): LanguageModel {
  switch (p) {
    case "claude":
      return anthropic(MODEL_IDS.claude);
    case "gpt":
      return openai(MODEL_IDS.gpt);
    case "grok":
      return xai.responses(MODEL_IDS.grok);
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

export function transcriptionModel() {
  return openai.transcription(MODEL_IDS.transcription);
}

export function speechModel() {
  return openai.speech(MODEL_IDS.speech);
}

export function modelIdFor(p: Provider): string {
  return p === "claude" ? MODEL_IDS.claude : p === "gpt" ? MODEL_IDS.gpt : MODEL_IDS.grok;
}

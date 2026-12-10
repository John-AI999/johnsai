import "server-only";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import { xai } from "@ai-sdk/xai";
import type { LanguageModel } from "ai";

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

/** Small, cheap model for background jobs: extraction, titles, explanations. */
export function fastModel(): LanguageModel {
  return anthropic(MODEL_IDS.claudeFast);
}

export function embeddingModel() {
  return openai.embeddingModel(MODEL_IDS.embedding);
}

export function transcriptionModel() {
  return openai.transcription(MODEL_IDS.transcription);
}

export function modelIdFor(p: Provider): string {
  return p === "claude" ? MODEL_IDS.claude : p === "gpt" ? MODEL_IDS.gpt : MODEL_IDS.grok;
}

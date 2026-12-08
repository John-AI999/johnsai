import "server-only";
import { embed, embedMany } from "ai";
import { embeddingModel } from "./models";
import { logUsage } from "./usage";

export async function embedText(text: string): Promise<number[]> {
  const { embedding, usage } = await embed({ model: embeddingModel(), value: text.slice(0, 8000) });
  await logUsage("openai", "embedding", "embed", usage?.tokens ?? 0, 0);
  return embedding;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const out: number[][] = [];
  // Batches keep each request well under provider limits.
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64).map((t) => t.slice(0, 8000));
    const { embeddings, usage } = await embedMany({ model: embeddingModel(), values: batch });
    await logUsage("openai", "embedding", "embed", usage?.tokens ?? 0, 0);
    out.push(...embeddings);
  }
  return out;
}

/** pgvector accepts the JSON array text form. */
export function toPgVector(v: number[]): string {
  return JSON.stringify(v);
}

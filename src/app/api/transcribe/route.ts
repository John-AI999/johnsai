import { transcribe } from "ai";
import { guarded } from "@/lib/api";
import { MODEL_IDS, transcriptionModel } from "@/lib/ai/models";
import { logUsage } from "@/lib/ai/usage";

export const maxDuration = 60;

/** Audio recording from the mic button → text for the input box. */
export const POST = guarded(async (req) => {
  const form = await req.formData();
  const audio = form.get("audio");
  if (!(audio instanceof File)) return Response.json({ error: "No audio" }, { status: 400 });
  if (audio.size > 20 * 1024 * 1024) return Response.json({ error: "Recording too long" }, { status: 413 });
  const { text } = await transcribe({
    model: transcriptionModel(),
    audio: new Uint8Array(await audio.arrayBuffer()),
  });
  await logUsage("openai", MODEL_IDS.transcription, "transcribe", 0, 0);
  return Response.json({ text });
});

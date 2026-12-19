import { transcribe } from "ai";
import { guarded } from "@/lib/api";
import { MODEL_IDS, transcriptionModel } from "@/lib/ai/models";
import { logUsage } from "@/lib/ai/usage";
import { getSetting } from "@/lib/settings";
import { cleanVoiceSettings, DEFAULT_VOICE } from "@/lib/voice/settings";

export const maxDuration = 60;

// Names and trade words the transcriber should spell right.
const VOCABULARY =
  "John Sachdeva, John Tailor, Sesanova, made-to-measure, bespoke, jacket, blazer, trousers, waistcoat, lapel, " +
  "chest, waist, seat, inseam, cuff, fabric, Loro Piana, Zegna, Vitale Barberis Canonico, Holland & Sherry, Airtable, CRM.";

/** Recording → text. From the mic button, or from Talk mode (fast=1: quicker model). */
export const POST = guarded(async (req) => {
  const form = await req.formData();
  const audio = form.get("audio");
  const fast = form.get("fast") === "1";
  if (!(audio instanceof File)) return Response.json({ error: "No audio" }, { status: 400 });
  if (audio.size > 20 * 1024 * 1024) return Response.json({ error: "Recording too long" }, { status: 413 });
  const { language } = cleanVoiceSettings(await getSetting("voice", DEFAULT_VOICE));
  const { text } = await transcribe({
    model: transcriptionModel(fast),
    audio: new Uint8Array(await audio.arrayBuffer()),
    providerOptions: {
      openai: {
        ...(language !== "auto" ? { language } : {}),
        prompt: `Business conversation with John Sachdeva about his tailoring business. ${VOCABULARY}`,
      },
    },
  });
  await logUsage("openai", fast ? MODEL_IDS.transcriptionFast : MODEL_IDS.transcription, "transcribe", 0, 0);
  return Response.json({ text });
});

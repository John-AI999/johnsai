import { generateSpeech } from "ai";
import { z } from "zod";
import { guarded } from "@/lib/api";
import { MODEL_IDS, speechModel } from "@/lib/ai/models";
import { logUsage } from "@/lib/ai/usage";
import { getSetting } from "@/lib/settings";
import { cleanVoiceSettings, DEFAULT_VOICE, VOICES } from "@/lib/voice/settings";

export const maxDuration = 60;

const Body = z.object({
  text: z.string().min(1).max(4000),
  // Only for the "Preview" button in Settings; normal replies use the saved voice.
  voice: z.enum(VOICES.map((v) => v.id) as [string, ...string[]]).optional(),
  speed: z.number().min(0.75).max(1.5).optional(),
});

/** Text → spoken audio (mp3) for replies read aloud. */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const saved = cleanVoiceSettings(await getSetting("voice", DEFAULT_VOICE));
  const { text } = parsed.data;
  const voice = parsed.data.voice ?? saved.voice;
  const speed = parsed.data.speed ?? saved.speed;

  const { audio } = await generateSpeech({
    model: speechModel(),
    text,
    voice,
    speed,
    outputFormat: "mp3",
    ...(MODEL_IDS.speech.startsWith("gpt-")
      ? { instructions: "You are John's personal assistant. Speak naturally and conversationally at a brisk, friendly pace, like a sharp assistant on a phone call." }
      : {}),
  });
  await logUsage("openai", MODEL_IDS.speech, "speak", text.length, 0);
  return new Response(audio.uint8Array as BodyInit, {
    headers: { "content-type": audio.mediaType || "audio/mpeg", "cache-control": "no-store" },
  });
});

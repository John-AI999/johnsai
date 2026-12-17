import { guarded } from "@/lib/api";
import { getSetting, putSetting } from "@/lib/settings";
import { cleanVoiceSettings, DEFAULT_VOICE } from "@/lib/voice/settings";

/** Saved voice settings, shared by every device John uses. */
export const GET = guarded(async () => {
  return Response.json(cleanVoiceSettings(await getSetting("voice", DEFAULT_VOICE)));
});

export const PUT = guarded(async (req) => {
  const v = cleanVoiceSettings(await req.json());
  await putSetting("voice", v);
  return Response.json(v);
});

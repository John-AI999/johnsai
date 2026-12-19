/** Voice settings shared by the server and the browser (no secrets here). */

export const VOICES = [
  { id: "ash", label: "Ash — warm, male" },
  { id: "onyx", label: "Onyx — deep, male" },
  { id: "echo", label: "Echo — clear, male" },
  { id: "verse", label: "Verse — expressive, male" },
  { id: "alloy", label: "Alloy — neutral" },
  { id: "sage", label: "Sage — calm, female" },
  { id: "coral", label: "Coral — bright, female" },
  { id: "nova", label: "Nova — friendly, female" },
  { id: "shimmer", label: "Shimmer — soft, female" },
  { id: "ballad", label: "Ballad — gentle" },
  { id: "fable", label: "Fable — British" },
] as const;

export type VoiceId = (typeof VOICES)[number]["id"];

/** The language John speaks. A fixed language stops the transcriber guessing (e.g. Japanese). */
export const LANGUAGES = [
  { id: "en", label: "English" },
  { id: "hi", label: "Hindi" },
  { id: "auto", label: "Detect automatically" },
] as const;
export type LanguageId = (typeof LANGUAGES)[number]["id"];

export interface VoiceSettings {
  /** When JohnsAI reads replies aloud by itself: only in Talk mode, or every reply. */
  readAloud: "talk" | "always";
  voice: VoiceId;
  speed: number;
  /** Seconds of silence that end John's turn in Talk mode. */
  pauseSeconds: number;
  language: LanguageId;
  /** Settings version: 2 = faster defaults (Dec 2026). */
  v?: number;
}

export const DEFAULT_VOICE: VoiceSettings = { readAloud: "talk", voice: "ash", speed: 1.05, pauseSeconds: 0.9, language: "en", v: 2 };

export function cleanVoiceSettings(v: unknown): VoiceSettings {
  const o = (v && typeof v === "object" ? v : {}) as Partial<VoiceSettings>;
  const num = (x: unknown, lo: number, hi: number, d: number) =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d;
  return {
    readAloud: o.readAloud === "always" || o.readAloud === "talk" ? o.readAloud : DEFAULT_VOICE.readAloud,
    voice: VOICES.some((x) => x.id === o.voice) ? (o.voice as VoiceId) : DEFAULT_VOICE.voice,
    speed: num(o.speed, 0.75, 1.5, DEFAULT_VOICE.speed),
    // Settings saved before v2 kept the old 1.2 s default pause: move them to the faster one once.
    pauseSeconds: !o.v && o.pauseSeconds === 1.2 ? DEFAULT_VOICE.pauseSeconds : num(o.pauseSeconds, 0.5, 3, DEFAULT_VOICE.pauseSeconds),
    language: LANGUAGES.some((l) => l.id === o.language) ? (o.language as LanguageId) : DEFAULT_VOICE.language,
    v: 2,
  };
}

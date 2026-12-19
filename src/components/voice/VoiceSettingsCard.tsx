"use client";

import { useEffect, useState } from "react";
import { DEFAULT_VOICE, LANGUAGES, VOICES, type VoiceSettings } from "@/lib/voice/settings";
import { unlockAudio } from "./audio";

const select = "rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none";

/** Settings → Voice. Saved on the server so the iPhone and the laptop sound the same. */
export function VoiceSettingsCard() {
  const [v, setV] = useState<VoiceSettings>(DEFAULT_VOICE);
  const [msg, setMsg] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    fetch("/api/voice")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setV(j))
      .catch(() => {});
  }, []);

  async function save(next: VoiceSettings) {
    setV(next);
    setMsg(null);
    const r = await fetch("/api/voice", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
    setMsg(r.ok ? "Saved" : ((await r.json().catch(() => ({}))).error ?? "Could not save"));
  }

  async function preview() {
    unlockAudio();
    setPlaying(true);
    setMsg(null);
    try {
      const r = await fetch("/api/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "Good morning John. Shall I go through today's orders?", voice: v.voice, speed: v.speed }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Voice failed");
      const url = URL.createObjectURL(await r.blob());
      const a = new Audio(url);
      a.onended = () => URL.revokeObjectURL(url);
      await a.play();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Voice failed");
    } finally {
      setPlaying(false);
    }
  }

  return (
    <section className="rounded-xl border border-rule bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-lg font-semibold">Voice</h2>
        {msg && <span className={`text-xs ${msg === "Saved" ? "text-ok" : "text-bad"}`}>{msg}</span>}
      </div>
      <p className="mt-1 text-sm text-ink-2">
        Tap the wave button next to the microphone to talk with JohnsAI. It listens, answers out loud, then listens again. Tap the circle to interrupt.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="block text-ink-2">Read replies aloud</span>
          <select className={select} value={v.readAloud} onChange={(e) => save({ ...v, readAloud: e.target.value as VoiceSettings["readAloud"] })}>
            <option value="talk">Only in Talk mode</option>
            <option value="always">Every reply, typed or spoken</option>
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-ink-2">Voice</span>
          <div className="flex gap-2">
            <select className={select} value={v.voice} onChange={(e) => save({ ...v, voice: e.target.value as VoiceSettings["voice"] })}>
              {VOICES.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
            <button type="button" onClick={preview} disabled={playing} className="rounded-md border border-rule px-3 text-ink-2 hover:text-ink disabled:opacity-50">
              {playing ? "…" : "Preview"}
            </button>
          </div>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-ink-2">Language you speak</span>
          <select className={select} value={v.language} onChange={(e) => save({ ...v, language: e.target.value as VoiceSettings["language"] })}>
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <span className="block text-xs text-ink-3">A fixed language stops JohnsAI mishearing you as another language.</span>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-ink-2">Speaking speed: {v.speed.toFixed(2)}×</span>
          <input type="range" min={0.75} max={1.5} step={0.05} value={v.speed} onChange={(e) => setV({ ...v, speed: Number(e.target.value) })} onPointerUp={() => save(v)} onKeyUp={() => save(v)} className="w-full accent-[var(--accent)]" />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block text-ink-2">Pause before I answer: {v.pauseSeconds.toFixed(1)} s</span>
          <input type="range" min={0.5} max={3} step={0.1} value={v.pauseSeconds} onChange={(e) => setV({ ...v, pauseSeconds: Number(e.target.value) })} onPointerUp={() => save(v)} onKeyUp={() => save(v)} className="w-full accent-[var(--accent)]" />
          <span className="block text-xs text-ink-3">Longer if JohnsAI answers before you finish a thought.</span>
        </label>
      </div>
      <p className="mt-4 text-xs text-ink-3">On iPhone, allow the microphone when Safari asks. Voice uses OpenAI speech (MODEL_TTS) and transcription.</p>
    </section>
  );
}

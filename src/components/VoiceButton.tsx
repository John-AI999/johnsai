"use client";

import { useRef, useState } from "react";

/** Records up to 5 minutes, sends the audio to /api/transcribe, returns text. */
export function VoiceButton({ onText, disabled }: { onText: (t: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function start() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timer.current) clearTimeout(timer.current);
        setState("working");
        try {
          const mime = r.mimeType || "audio/webm";
          const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
          const fd = new FormData();
          fd.append("audio", new File(chunks.current, `voice.${ext}`, { type: mime }));
          const res = await fetch("/api/transcribe", { method: "POST", body: fd });
          const j = await res.json();
          if (!res.ok) throw new Error(j.error ?? "Transcription failed");
          if (j.text) onText(j.text);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Transcription failed");
        } finally {
          setState("idle");
        }
      };
      r.start();
      rec.current = r;
      setState("recording");
      timer.current = setTimeout(() => r.state === "recording" && r.stop(), 5 * 60 * 1000);
    } catch {
      setError("Microphone not available. Allow mic access in the browser.");
    }
  }

  function stop() {
    rec.current?.stop();
  }

  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled || state === "working"}
        onClick={state === "recording" ? stop : start}
        title={state === "recording" ? "Stop and transcribe" : "Speak your question"}
        aria-label={state === "recording" ? "Stop recording" : "Record voice"}
        className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
          state === "recording"
            ? "animate-pulse border-bad bg-bad-soft text-bad"
            : "border-rule text-ink-2 hover:border-accent hover:text-accent"
        } disabled:opacity-40`}
      >
        {state === "working" ? (
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />
        ) : state === "recording" ? (
          <span className="h-3 w-3 rounded-sm bg-bad" />
        ) : (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" />
            <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" />
          </svg>
        )}
      </button>
      {error && <div className="absolute bottom-11 left-0 w-60 rounded bg-bad-soft p-2 text-xs text-bad">{error}</div>}
    </div>
  );
}

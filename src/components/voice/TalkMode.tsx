"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listen, transcribeBlob, type Listening, type Speaker } from "./audio";

type Phase = "listening" | "transcribing" | "thinking" | "speaking" | "paused";

const LABEL: Record<Phase, string> = {
  listening: "Listening…",
  transcribing: "Got it…",
  thinking: "Thinking…",
  speaking: "Speaking — tap to interrupt",
  paused: "Tap to talk",
};

/**
 * Hands-free conversation: listen → transcribe → send → speak the reply → listen again.
 * Replaces the message box while it is on.
 */
export function TalkMode({
  speaker,
  busy,
  failed,
  pauseSeconds,
  onSend,
  onStopReply,
  onExit,
}: {
  speaker: Speaker;
  busy: boolean;
  failed: boolean;
  pauseSeconds: number;
  onSend: (text: string) => void;
  onStopReply: () => void;
  onExit: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("paused");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const current = useRef<Listening | null>(null);
  const phaseRef = useRef<Phase>("paused");
  const alive = useRef(true);
  // Live value of `busy` for timers (a closure would see an old one), and whether
  // the reply has actually started since John's turn was sent.
  const busyRef = useRef(busy);
  const sawReply = useRef(false);
  const sentAt = useRef(0);
  useEffect(() => {
    busyRef.current = busy;
    if (busy) sawReply.current = true;
  }, [busy]);

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const startListening = useCallback(async () => {
    if (!alive.current || current.current) return;
    speaker.stop();
    setNote(null);
    setLevel(0);
    go("listening");
    let l: Listening;
    try {
      l = await listen({ pauseMs: pauseSeconds * 1000, onLevel: setLevel });
    } catch {
      setNote("Microphone not available. Allow microphone access for this site, then tap to talk.");
      go("paused");
      return;
    }
    current.current = l;
    const blob = await l.result;
    current.current = null;
    setLevel(0);
    if (!alive.current || phaseRef.current !== "listening") return;
    if (!blob) {
      setNote("I didn't hear anything. Tap to talk.");
      go("paused");
      return;
    }
    go("transcribing");
    try {
      const text = await transcribeBlob(blob, true);
      if (!alive.current) return;
      if (!text) {
        setNote("I couldn't make that out. Tap to try again.");
        go("paused");
        return;
      }
      setHeard(text);
      sawReply.current = false;
      sentAt.current = Date.now();
      go("thinking");
      onSend(text);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not understand the recording");
      go("paused");
    }
  }, [go, onSend, pauseSeconds, speaker]);

  // Start listening as soon as Talk mode opens; clean up when it closes.
  useEffect(() => {
    alive.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    startListening();
    return () => {
      alive.current = false;
      current.current?.cancel();
      speaker.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reply streaming / speaking → when both are finished, listen again.
  useEffect(() => {
    const check = () => {
      const p = phaseRef.current;
      if (p !== "thinking" && p !== "speaking") return;
      if (speaker.speaking) return go("speaking");
      if (busyRef.current) return;
      // The reply hasn't started yet (the request is still on its way): keep waiting,
      // unless nothing has happened for a long time.
      if (!sawReply.current && Date.now() - sentAt.current < 20000) return;
      // Give the last sentences a moment to be queued before deciding the reply is over.
      setTimeout(() => {
        if (!alive.current) return;
        const q = phaseRef.current;
        if ((q === "thinking" || q === "speaking") && !speaker.speaking && !busyRef.current) {
          if (speaker.lastError) {
            setNote(`Couldn't play the reply aloud: ${speaker.lastError}`);
            go("paused");
          } else startListening();
        }
      }, 500);
    };
    check();
    return speaker.on(check);
  }, [busy, go, speaker, startListening]);

  useEffect(() => {
    if (failed && (phaseRef.current === "thinking" || phaseRef.current === "speaking")) {
      setNote("That reply didn't come through. Tap to talk again.");
      go("paused");
    }
  }, [failed, go]);

  // Esc also leaves voice mode (keyboard users).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onExit();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onExit]);

  // Keep the phone screen on while talking; pause if John switches apps.
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } };
    nav.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => {});
    const onHide = () => {
      if (document.visibilityState === "hidden" && phaseRef.current === "listening") {
        current.current?.cancel();
        go("paused");
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      lock?.release().catch(() => {});
    };
  }, [go]);

  function tap() {
    if (phase === "listening") current.current?.stop();
    else if (phase === "speaking") {
      speaker.stop();
      startListening();
    } else if (phase === "paused") startListening();
  }

  const ring = phase === "listening" ? 1 + level * 0.3 : 1;

  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-rule bg-card px-4 py-5 shadow-sm">
      <button
        type="button"
        onClick={tap}
        aria-label={LABEL[phase]}
        className="relative flex h-20 w-20 items-center justify-center rounded-full bg-accent text-accent-ink transition active:scale-95"
      >
        <span
          className="absolute inset-0 rounded-full bg-accent/25 transition-transform duration-75"
          style={{ transform: `scale(${ring})` }}
          aria-hidden
        />
        {phase === "transcribing" || phase === "thinking" ? (
          <span className="relative h-6 w-6 animate-spin rounded-full border-2 border-accent-ink border-t-transparent" />
        ) : phase === "speaking" ? (
          <svg className="relative" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" strokeLinecap="round" />
          </svg>
        ) : (
          <svg className="relative" width="28" height="28" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" />
            <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" />
          </svg>
        )}
      </button>
      <p className="text-sm font-medium text-ink" aria-live="polite">
        {LABEL[phase]}
      </p>
      {heard && phase !== "listening" && <p className="max-w-md text-center text-sm text-ink-2">“{heard}”</p>}
      {note && <p className="max-w-md text-center text-sm text-warn">{note}</p>}
      <div className="flex gap-2">
        {phase === "thinking" && busy && (
          <button type="button" onClick={onStopReply} className="rounded-full border border-rule px-3 py-1 text-sm text-ink-2 hover:text-ink">
            Stop reply
          </button>
        )}
        <button type="button" onClick={onExit} className="flex items-center gap-1.5 rounded-full border border-rule px-3 py-1 text-sm text-ink hover:border-accent">
          <span aria-hidden>✕</span> End voice chat
        </button>
      </div>
    </div>
  );
}

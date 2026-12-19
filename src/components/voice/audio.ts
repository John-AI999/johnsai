"use client";

import { chunksOf, nextChunk, speakable } from "@/lib/voice/speech-text";

/*
 * Browser audio for JohnsAI voice: one shared AudioContext (unlocked on a tap,
 * which iPhone Safari requires), a queue that speaks replies while they stream,
 * and a recorder that ends John's turn when he stops talking.
 */

let ctx: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

/** Call from a click/tap handler so later playback is allowed (iOS). */
export function unlockAudio() {
  const c = audioContext();
  if (!c) return;
  if (c.state !== "running") c.resume().catch(() => {});
  try {
    const b = c.createBuffer(1, 1, 22050);
    const s = c.createBufferSource();
    s.buffer = b;
    s.connect(c.destination);
    s.start(0);
  } catch {}
}

/** `fast`: Talk mode (quicker model for short turns). */
export async function transcribeBlob(blob: Blob, fast = false): Promise<string> {
  const mime = blob.type || "audio/webm";
  const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
  const fd = new FormData();
  fd.append("audio", new File([blob], `voice.${ext}`, { type: mime }));
  if (fast) fd.append("fast", "1");
  const res = await fetch("/api/transcribe", { method: "POST", body: fd });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? "Could not understand the recording");
  return (j.text ?? "").trim();
}

type Listener = (speaking: boolean) => void;

/** Speaks text in order. Replies are fed in as they stream; nothing is spoken twice. */
export class Speaker {
  private gen = 0;
  private chain: Promise<void> = Promise.resolve();
  private pending = 0;
  private source: AudioBufferSourceNode | null = null;
  private el: HTMLAudioElement | null = null;
  private key: string | null = null;
  private offset = 0;
  private first = true;
  private listeners = new Set<Listener>();
  /** Last playback problem, shown in Talk mode. */
  lastError: string | null = null;

  get speaking() {
    return this.pending > 0;
  }

  on(cb: Listener) {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit() {
    for (const cb of this.listeners) cb(this.speaking);
  }

  stop() {
    this.gen++;
    this.pending = 0;
    this.key = null;
    try {
      this.source?.stop();
    } catch {}
    this.el?.pause();
    this.source = null;
    this.emit();
  }

  /** Feed the reply so far; speaks each new complete sentence. `key` identifies the reply. */
  follow(key: string, markdown: string, done: boolean) {
    if (key !== this.key) {
      this.key = key;
      this.offset = 0;
      this.first = true;
    }
    const text = speakable(markdown, done);
    for (;;) {
      const n = nextChunk(text, this.offset, done, this.first);
      if (!n) break;
      this.offset = n.end;
      if (!n.chunk) continue;
      this.first = false;
      this.enqueue(n.chunk);
    }
  }

  /** Read one whole reply (the Listen button). */
  say(markdown: string) {
    this.stop();
    this.key = "say";
    for (const c of chunksOf(speakable(markdown, true))) this.enqueue(c);
  }

  private enqueue(text: string) {
    const g = this.gen;
    this.pending++;
    this.emit();
    // Fetch now (so the next sentence is ready), play in order.
    const audio = fetch("/api/speak", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Voice failed (${r.status})`);
      return r.arrayBuffer();
    });
    audio.catch(() => {});
    this.chain = this.chain.then(async () => {
      try {
        if (g !== this.gen) return;
        const buf = await audio;
        if (g !== this.gen) return;
        await this.play(buf, g);
        this.lastError = null;
      } catch (e) {
        this.lastError = e instanceof Error ? e.message : "Voice failed";
      } finally {
        if (g === this.gen) {
          this.pending = Math.max(0, this.pending - 1);
          this.emit();
        }
      }
    });
  }

  private async play(buf: ArrayBuffer, g: number) {
    const c = audioContext();
    if (c) {
      if (c.state !== "running") await c.resume().catch(() => {});
      const decoded = await c.decodeAudioData(buf.slice(0));
      if (g !== this.gen) return;
      await new Promise<void>((resolve) => {
        const s = c.createBufferSource();
        s.buffer = decoded;
        s.connect(c.destination);
        s.onended = () => resolve();
        this.source = s;
        s.start();
      });
      return;
    }
    const url = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }));
    try {
      this.el ??= new Audio();
      this.el.src = url;
      await new Promise<void>((resolve) => {
        this.el!.onended = () => resolve();
        this.el!.onpause = () => resolve();
        this.el!.play().catch(() => resolve());
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export interface Listening {
  /** Resolves with the recording, or null if John never spoke (or it was cancelled). */
  result: Promise<Blob | null>;
  /** End the turn now and keep what was said. */
  stop(): void;
  /** Throw the recording away. */
  cancel(): void;
}

/** Records one turn. Ends after `pauseMs` of silence once John has started speaking. */
export async function listen(opts: {
  pauseMs: number;
  maxWaitMs?: number;
  maxMs?: number;
  onLevel?: (level: number) => void;
  onHeard?: () => void;
}): Promise<Listening> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

  const c = audioContext();
  let analyser: AnalyserNode | null = null;
  let src: MediaStreamAudioSourceNode | null = null;
  if (c) {
    if (c.state !== "running") await c.resume().catch(() => {});
    src = c.createMediaStreamSource(stream);
    analyser = c.createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
  }

  let keep = true;
  let heard = false;
  let finished = false;
  const started = performance.now();
  let lastVoice = started;
  let floor = 0;
  let floorSamples = 0;
  const data = new Float32Array(analyser?.fftSize ?? 1024);

  let resolve!: (b: Blob | null) => void;
  const result = new Promise<Blob | null>((r) => (resolve = r));

  const cleanup = () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    try {
      src?.disconnect();
    } catch {}
  };
  rec.onstop = () => {
    cleanup();
    resolve(keep && chunks.length ? new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }) : null);
  };
  const end = (k: boolean) => {
    if (finished) return;
    finished = true;
    keep = k;
    if (rec.state !== "inactive") rec.stop();
    else {
      cleanup();
      resolve(null);
    }
  };

  const timer = setInterval(() => {
    const now = performance.now();
    if (analyser) {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += v * v;
      const rms = Math.sqrt(sum / data.length);
      opts.onLevel?.(Math.min(1, rms * 10));
      if (now - started < 350) {
        floor = (floor * floorSamples + rms) / ++floorSamples;
      } else {
        const threshold = Math.max(0.012, floor * 3);
        if (rms > threshold) {
          if (!heard) opts.onHeard?.();
          heard = true;
          lastVoice = now;
        }
      }
      if (heard && now - lastVoice > opts.pauseMs) end(true);
      if (!heard && now - started > (opts.maxWaitMs ?? 15000)) end(false);
    }
    if (now - started > (opts.maxMs ?? 120000)) end(true);
  }, 60);

  rec.start(250);
  return { result, stop: () => end(true), cancel: () => end(false) };
}

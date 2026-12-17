import "server-only";

/*
 * Live replies kept in memory while they stream, so a client that lost its
 * connection (phone locked, app switched, Wi-Fi → 4G) can reconnect and get the
 * whole reply replayed, then the rest live. The database holds the record; this
 * only covers the minutes while a reply is being written. JohnsAI runs as one
 * process (pm2 fork mode), so memory is shared by all requests.
 */

interface Live {
  runId: string;
  conversationId: string;
  chunks: string[];
  done: boolean;
  wake: Set<() => void>;
  abort: AbortController;
  finishedAt?: number;
}

const g = globalThis as unknown as { __johnsaiLive?: Map<string, Live> };
const LIVE: Map<string, Live> = (g.__johnsaiLive ??= new Map());

const KEEP_MS = 10 * 60 * 1000;

function sweep() {
  const now = Date.now();
  for (const [id, r] of LIVE) if (r.done && r.finishedAt && now - r.finishedAt > KEEP_MS) LIVE.delete(id);
}

export function createLive(runId: string, conversationId: string): AbortController {
  sweep();
  const abort = new AbortController();
  LIVE.set(runId, { runId, conversationId, chunks: [], done: false, wake: new Set(), abort });
  return abort;
}

/** Reads the reply's SSE stream to the end, whether or not anyone is listening. */
export async function pump(runId: string, sse: ReadableStream<string>, onChunk?: (chunk: string) => void) {
  const r = LIVE.get(runId);
  const reader = sse.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (r) {
        r.chunks.push(value);
        for (const w of r.wake) w();
      }
      onChunk?.(value);
    }
  } finally {
    if (r) {
      r.done = true;
      r.finishedAt = Date.now();
      for (const w of r.wake) w();
    }
  }
}

export function isLive(runId: string) {
  const r = LIVE.get(runId);
  return Boolean(r && !r.done);
}

export function stopLive(runId: string) {
  LIVE.get(runId)?.abort.abort();
}

/** Full replay from the first chunk, then live chunks until the reply ends. */
export function replay(runId: string): ReadableStream<string> | null {
  const r = LIVE.get(runId);
  if (!r) return null;
  let i = 0;
  let wake: (() => void) | null = null;
  return new ReadableStream<string>({
    async pull(controller) {
      for (;;) {
        if (i < r.chunks.length) {
          controller.enqueue(r.chunks[i++]);
          return;
        }
        if (r.done) {
          if (wake) r.wake.delete(wake);
          controller.close();
          return;
        }
        await new Promise<void>((resolve) => {
          wake = () => resolve();
          r.wake.add(wake);
        });
        if (wake) r.wake.delete(wake);
      }
    },
    cancel() {
      if (wake) r.wake.delete(wake);
    },
  });
}

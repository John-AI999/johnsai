/**
 * Turns a markdown reply into text worth hearing, and cuts it into chunks
 * that can be spoken while the reply is still streaming.
 * Pure functions: shared by the browser and the tests.
 */

/** Markdown → plain spoken text. While streaming (done=false) an unfinished code block is held back. */
export function speakable(md: string, done = true): string {
  let s = md.replace(/\r/g, "");

  // Fenced code: say it is on screen. An unclosed fence while streaming: stop there.
  const fences = s.match(/```/g)?.length ?? 0;
  if (fences % 2 === 1) {
    const i = s.lastIndexOf("```");
    s = done ? s.slice(0, i) + "\n(code shown on screen)\n" : s.slice(0, i);
  }
  s = s.replace(/```[\s\S]*?```/g, "\n(code shown on screen)\n");

  // Tables: one mention per table.
  const lines = s.split("\n");
  const out: string[] = [];
  let inTable = false;
  for (const line of lines) {
    if (/^\s*\|.*\|\s*$/.test(line) || /^\s*\|?\s*:?-{3,}/.test(line)) {
      if (!inTable) out.push("(table shown on screen)");
      inTable = true;
      continue;
    }
    inTable = false;
    out.push(line);
  }
  s = out.join("\n");

  s = s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links → text
    .replace(/https?:\/\/\S+/g, "link") // bare urls
    .replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, (_, t: string) => (/[.!?:]$/.test(t) ? t : `${t}.`)) // headings
    .replace(/^\s*>\s?/gm, "") // quotes
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, "") // list markers, task boxes
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, "") // rules
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_`#]+/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return s;
}

/**
 * Next piece to speak, starting at `from` in the spoken text.
 * While streaming, only complete sentences are released; the first chunk is
 * kept short so speech starts quickly, later chunks are longer.
 * Returns null when there is nothing ready yet.
 */
export function nextChunk(text: string, from: number, done: boolean, first: boolean): { chunk: string; end: number } | null {
  const rest = text.slice(from);
  if (!rest.trim()) return null;
  // The first piece is short so John hears something quickly; the rest are
  // fetched while earlier pieces play, so they can be longer.
  const min = first ? 18 : 140;
  const max = 900;

  // Sentence ends: . ! ? followed by space/newline, or a line break.
  // For the first piece a comma or dash after a few words also counts.
  const ends: number[] = [];
  const re = first ? /[.!?…]["')\]]?(?=\s)|\n|[,;:–—](?=\s)/g : /[.!?…]["')\]]?(?=\s)|\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest))) {
    const e = m.index + m[0].length;
    if (/[,;:–—]/.test(m[0]) && e < 40) continue; // a comma only after ~6 words
    ends.push(e);
  }

  let cut = -1;
  for (const e of ends) {
    if (e > max) break;
    cut = e;
    if (e >= min) break;
  }
  if (done) {
    if (rest.length <= max) cut = rest.length;
    else if (cut < 0) cut = rest.lastIndexOf(" ", max) > 0 ? rest.lastIndexOf(" ", max) : max;
  } else {
    if (cut < 0 || cut < min) {
      // not enough for a chunk yet, unless the text is getting long without a stop
      if (rest.length > max) cut = rest.lastIndexOf(" ", max) > 0 ? rest.lastIndexOf(" ", max) : max;
      else return null;
    }
  }
  const chunk = rest.slice(0, cut).replace(/\s+/g, " ").trim();
  return { chunk, end: from + cut };
}

/** Whole text split for one-off playback (the Listen button). */
export function chunksOf(text: string): string[] {
  const out: string[] = [];
  let at = 0;
  let first = true;
  for (;;) {
    const n = nextChunk(text, at, true, first);
    if (!n) break;
    if (n.chunk) out.push(n.chunk);
    at = n.end;
    first = false;
  }
  return out;
}

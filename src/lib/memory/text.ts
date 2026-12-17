/** Pure helpers for the memory system (no database, no models), unit-tested. */

export const MEMORY_KINDS = [
  "business", "technical", "preference", "principle", "instruction", "rule",
  "tailoring", "decision", "correction", "feedback", "reasoning", "people", "operations",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const KIND_LABEL: Record<string, string> = {
  business: "Business", technical: "Technical", preference: "Preference", principle: "Principle",
  instruction: "Instruction", rule: "Business rule", tailoring: "Tailoring", decision: "Decision",
  correction: "Correction", feedback: "Feedback", reasoning: "Reasoning", people: "People",
  operations: "Operations", role: "Role", problem: "Problem", communication: "Communication", other: "Other",
};

/** Same meaning in different spacing/case/punctuation → same fingerprint. */
export function fingerprint(text: string): string {
  const norm = text.toLowerCase().replace(/\.(?!\d)/g, " ").replace(/[^a-z0-9.]+/g, " ").replace(/\s+/g, " ").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0") + norm.length.toString(16);
}

/** Cheap filter so "thanks" or "ok" never costs a model call. */
export function worthLearning(userTexts: string[]): boolean {
  const all = userTexts.join(" ").trim();
  if (!all) return false;
  const words = all.split(/\s+/).length;
  if (words >= 8) return true;
  return /\b(always|never|rule|prefer|remember|wrong|correct|instead|don't|do not|must|should|policy|from now)\b/i.test(all);
}

export interface TranscriptMessage {
  role: "user" | "assistant";
  text: string;
  model?: string | null;
}

/** Earlier messages as context, then the new part the learner should read. */
export function transcript(messages: TranscriptMessage[], from: number, contextCount = 4): string {
  const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n) + " …" : t);
  const line = (m: TranscriptMessage) =>
    m.role === "user" ? `John: ${clip(m.text, 4000)}` : `Assistant${m.model ? ` (${m.model})` : ""}: ${clip(m.text, 1500)}`;
  const before = messages.slice(Math.max(0, from - contextCount), from).map(line);
  const after = messages.slice(from).map(line);
  return `${before.length ? `EARLIER (context only, already learned):\n${before.join("\n\n")}\n\n` : ""}NEW (learn from this part):\n${after.join("\n\n")}`;
}

const fmtDate = (d: string | Date | null | undefined, tz = "Asia/Kolkata") =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: tz }) : null;

export interface MemoryItem {
  id: string;
  category: string;
  title: string;
  content: string;
  quote?: string | null;
  source: string;
  source_ref?: string | null;
  source_at?: string | null;
  conversation_id?: string | null;
  version?: number;
  approved_at?: string | null;
  supersedes?: string | null;
  importance?: string;
  similarity?: number;
}

/** Where an item came from, in words John recognises. */
export function sourceLine(it: Pick<MemoryItem, "source" | "source_ref" | "source_at" | "approved_at">, tz?: string): string {
  const when = fmtDate(it.source_at, tz);
  const ref = it.source_ref ? `“${it.source_ref}”` : null;
  const where: Record<string, string> = {
    conversation: `our chat${ref ? ` ${ref}` : ""}`,
    correction: `your correction${ref ? ` in ${ref}` : ""}`,
    clarification: "your answer to a review question",
    import_claude: "your Claude history",
    import_chatgpt: "your ChatGPT history",
    import_grok: "your Grok history",
    memory_dump: "your saved memory notes",
    interview: `our chat${ref ? ` ${ref}` : ""}`,
    manual: "the Knowledge page",
  };
  const approved = fmtDate(it.approved_at, tz);
  return `${where[it.source] ?? it.source}${when ? ` on ${when}` : ""}${approved ? `; approved ${approved}` : ""}`;
}

/** The block given to every model (Claude, GPT, Grok) before it answers. */
export function formatMemory(items: MemoryItem[], tz?: string): string {
  if (!items.length) return "";
  return items
    .map((it, i) => {
      const tags = [KIND_LABEL[it.category] ?? it.category, it.importance === "important" ? "important" : null, it.version && it.version > 1 ? `v${it.version}` : null]
        .filter(Boolean)
        .join(", ");
      return `[K${i + 1}] (${tags}) ${it.title}: ${it.content}${it.quote ? `\n     John said: "${it.quote}"` : ""}${it.supersedes ? "\n     (This replaced an earlier version.)" : ""}\n     Source: ${sourceLine(it, tz)}`;
    })
    .join("\n");
}

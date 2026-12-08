/**
 * Parsers for AI-assistant data exports. Pure functions, no I/O.
 * Only John's OWN messages are kept: assistant replies are dropped, because
 * an answer an AI gave is not John's knowledge.
 */

export interface UserTurn {
  text: string;
  date: string | null; // YYYY-MM-DD
}

export interface Conversation {
  source: "chatgpt" | "claude" | "grok";
  title: string;
  date: string | null;
  turns: UserTurn[];
}

function day(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

const clean = (s: string) => s.replace(/\u0000/g, "").trim();

/** ChatGPT: conversations.json → [{ title, create_time, mapping: { id: { message } } }] */
export function parseChatGPT(json: unknown): Conversation[] {
  if (!Array.isArray(json)) return [];
  return json.map((c: Record<string, unknown>) => {
    const mapping = (c.mapping ?? {}) as Record<string, { message?: Record<string, unknown> | null }>;
    const turns: (UserTurn & { t: number })[] = [];
    for (const node of Object.values(mapping)) {
      const m = node?.message;
      if (!m) continue;
      const role = (m.author as { role?: string } | undefined)?.role;
      if (role !== "user") continue;
      const content = m.content as { parts?: unknown[]; text?: string } | undefined;
      const text = clean(
        (content?.parts ?? [])
          .map((p) => (typeof p === "string" ? p : typeof (p as { text?: unknown })?.text === "string" ? (p as { text: string }).text : ""))
          .join("\n") || content?.text || "",
      );
      if (!text) continue;
      const t = typeof m.create_time === "number" ? m.create_time : 0;
      turns.push({ text, date: day(m.create_time), t });
    }
    turns.sort((a, b) => a.t - b.t);
    return {
      source: "chatgpt" as const,
      title: String(c.title ?? "Untitled"),
      date: day(c.create_time),
      turns: turns.map(({ text, date }) => ({ text, date })),
    };
  }).filter((c) => c.turns.length > 0);
}

/** Claude: conversations.json → [{ name, created_at, chat_messages: [{ sender, text, content, created_at }] }] */
export function parseClaude(json: unknown): Conversation[] {
  if (!Array.isArray(json)) return [];
  return json.map((c: Record<string, unknown>) => {
    const msgs = (c.chat_messages ?? []) as Record<string, unknown>[];
    const turns = msgs
      .filter((m) => m.sender === "human")
      .map((m) => {
        const fromContent = Array.isArray(m.content)
          ? (m.content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text ?? "").join("\n")
          : "";
        return { text: clean(fromContent || String(m.text ?? "")), date: day(m.created_at) };
      })
      .filter((t) => t.text);
    return { source: "claude" as const, title: String(c.name ?? "Untitled"), date: day(c.created_at), turns };
  }).filter((c) => c.turns.length > 0);
}

/**
 * Grok (and anything else): the export format is not stable, so walk the JSON
 * and collect any object that looks like a user message.
 */
export function parseGeneric(json: unknown, source: Conversation["source"] = "grok"): Conversation[] {
  const USER = new Set(["user", "human", "USER", "HUMAN"]);
  const out: Conversation[] = [];

  const textOf = (o: Record<string, unknown>): string => {
    for (const k of ["message", "text", "content", "query", "prompt"]) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v;
      if (Array.isArray(v)) {
        const s = v.map((p) => (typeof p === "string" ? p : typeof (p as { text?: unknown })?.text === "string" ? (p as { text: string }).text : "")).join("\n");
        if (s.trim()) return s;
      }
    }
    return "";
  };
  const isUser = (o: Record<string, unknown>) => {
    const r = o.role ?? o.sender ?? (o.author as { role?: unknown } | undefined)?.role ?? o.author;
    return typeof r === "string" && USER.has(r);
  };

  const visitConversation = (conv: Record<string, unknown>) => {
    const turns: UserTurn[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        const o = v as Record<string, unknown>;
        if (isUser(o)) {
          const t = clean(textOf(o));
          if (t) turns.push({ text: t, date: day(o.create_time ?? o.created_at ?? o.timestamp ?? o.createTime) });
          return;
        }
        Object.values(o).forEach(walk);
      }
    };
    walk(conv);
    if (turns.length)
      out.push({
        source,
        title: String(conv.title ?? conv.name ?? "Untitled"),
        date: day(conv.create_time ?? conv.created_at ?? conv.createTime) ?? turns[0]?.date ?? null,
        turns,
      });
  };

  const root = json as Record<string, unknown> | unknown[];
  const list = Array.isArray(root)
    ? root
    : Array.isArray((root as Record<string, unknown>)?.conversations)
      ? ((root as Record<string, unknown>).conversations as unknown[])
      : [root];
  for (const c of list) if (c && typeof c === "object") visitConversation(c as Record<string, unknown>);
  return out;
}

const WORK_TERMS =
  /\b(tailor|tailoring|suit|suits|jacket|trouser|shirt|blazer|waistcoat|bespoke|made[- ]to[- ]measure|mtm|measurement|measure|fabric|cloth|lining|fit|fitting|alteration|remake|pattern|cutting|factory|production|order|orders|customer|client|sesanova|john tailor|showroom|store|staff|supplier|vendor|pricing|price|margin|sales|marketing|brand|business|invoice|delivery|crm|airtable|zoho|inventory|stitch|stitching|sleeve|collar|lapel|chest|waist|hip|inseam|shoulder)\b/i;

/** Keeps conversations that look work-related, unless `all` is set. */
export function isWorkRelated(c: Conversation): boolean {
  return WORK_TERMS.test(c.title) || c.turns.some((t) => WORK_TERMS.test(t.text));
}

/** Joins a conversation's user turns into extraction-sized pieces (~12k chars). */
export function toBatches(c: Conversation, max = 12000): string[] {
  const out: string[] = [];
  let cur = "";
  for (const t of c.turns) {
    const line = `[${t.date ?? c.date ?? "undated"}] ${t.text}`;
    if (cur && cur.length + line.length > max) {
      out.push(cur);
      cur = "";
    }
    cur += (cur ? "\n\n" : "") + line.slice(0, max);
  }
  if (cur) out.push(cur);
  return out;
}

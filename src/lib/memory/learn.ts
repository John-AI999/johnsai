import "server-only";
import { generateText, Output } from "ai";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import { memoryModel, MODEL_IDS } from "@/lib/ai/models";
import { embedTexts, toPgVector } from "@/lib/ai/embeddings";
import { logUsage } from "@/lib/ai/usage";
import { getSetting } from "@/lib/settings";
import { fingerprint, MEMORY_KINDS, transcript, worthLearning, type TranscriptMessage } from "./text";

/*
 * The learner: after each turn it reads what is new in the conversation,
 * pulls out what John taught (rules, preferences, decisions, corrections…),
 * compares each item with what is already known, and saves it. By default it
 * is used straight away (Settings → Memory: "learn automatically"); a newer
 * version replaces the old one, which moves to Outdated. Undo restores it.
 */

/** Learned knowledge is used immediately unless John turned that off. */
export async function autoApprove(): Promise<boolean> {
  const v = await getSetting<{ autoApprove?: boolean }>("memory", { autoApprove: true });
  return v?.autoApprove !== false;
}

const Candidate = z.object({
  kind: z.enum(MEMORY_KINDS),
  title: z.string().describe("Short name, max 10 words, e.g. 'Minimum chest ease for jackets'"),
  statement: z
    .string()
    .describe("The knowledge as one or two standalone sentences about John's business, with every number and unit. Must make sense without the chat."),
  quote: z.string().describe("John's exact words this comes from (empty string if he only confirmed it)"),
  reasoning: z.string().describe("Why John wants it this way, if he said; else empty string"),
  importance: z.enum(["normal", "important"]).describe("important = business rules, measurements, prices, quality standards, commitments to customers or the factory"),
  is_correction: z.boolean().describe("true if John is correcting the assistant or changing something he said before"),
});
type Candidate = z.infer<typeof Candidate>;

const EXTRACT_INSTRUCTIONS = `MEMORY_EXTRACTION
You maintain the long-term professional memory of John Sachdeva's private assistant. John runs the John Tailor brand and Sesanova (made-to-measure tailoring).

Read the NEW part of the conversation and extract knowledge worth remembering for future conversations:
business facts, technical knowledge, working preferences, decision-making principles, standing instructions, business rules (tailoring, measurements, pricing, quality, factory, customers), corrections, feedback on the assistant's answers, and the reasoning behind John's decisions.

Rules:
- Only what John himself stated or clearly confirmed. Never the assistant's own suggestions unless John explicitly agreed ("yes, do that from now on").
- Durable knowledge only. Skip one-off tasks ("draft an email to Ravi"), questions, small talk, and facts the assistant looked up from the CRM, email, files or the web.
- Professional only. Skip health, family, money or other personal details.
- When John corrects the assistant or changes an earlier rule, output the CORRECT version as the statement and set is_correction=true.
- One item per distinct rule or fact. Keep numbers and units exact. Write statements in the third person ("John wants…", "Jackets need…").
- If nothing durable was said, return an empty list. Most turns teach nothing; that is fine.`;

const Relation = z.object({
  results: z.array(
    z.object({
      index: z.number().int(),
      relation: z.enum(["new", "duplicate", "update", "contradiction"]),
      target_id: z.string().describe("id of the existing item it duplicates, updates or contradicts; empty for new"),
      note: z.string().describe("One sentence for John: what changes, or what conflicts"),
    }),
  ),
});

const RELATION_INSTRUCTIONS = `MEMORY_RELATION
You compare newly learned knowledge with what John's assistant already knows.
For each candidate decide:
- duplicate: says the same thing as an existing item (wording may differ).
- update: the same topic, and the candidate is a newer or more precise version that should replace the existing item (e.g. a number changed, or John corrected it).
- contradiction: the same topic but it conflicts with the existing item and it is not clear John meant to replace it.
- new: none of the existing items cover it.
Only compare with the existing items listed for that candidate.`;

interface SourceInfo {
  source: "conversation" | "correction" | "clarification";
  conversationId: string | null;
  messageId: string | null;
  sourceRef: string | null;
}

export interface LearnResult {
  created: { id: string; title: string; relation: string; supersedes: string | null }[];
  duplicates: number;
  skipped?: string;
}

async function startRun(kind: "extract" | "correction" | "daily", conversationId: string | null) {
  const { data } = await db().from("ai_memory_runs").insert({ kind, conversation_id: conversationId }).select("id").single();
  return (data?.id as string | undefined) ?? null;
}
async function endRun(id: string | null, stats: unknown, error?: string) {
  if (!id) return;
  await db().from("ai_memory_runs").update({ finished_at: new Date().toISOString(), stats, error: error ?? null }).eq("id", id);
}

async function extract(text: string, hint?: string): Promise<Candidate[]> {
  const { output, usage } = await generateText({
    model: memoryModel(),
    output: Output.object({ schema: z.object({ items: z.array(Candidate) }) }),
    instructions: EXTRACT_INSTRUCTIONS + (hint ? `\n\n${hint}` : ""),
    prompt: text,
  });
  await logUsage("claude", MODEL_IDS.claude, "memory-extract", usage.inputTokens ?? 0, usage.outputTokens ?? 0);
  return (output?.items ?? []).filter((c) => c.statement.trim().length > 5);
}

interface Neighbour {
  id: string;
  category: string;
  title: string;
  content: string;
  status: string;
  importance: string;
  similarity: number;
}

/** Compares candidates with existing knowledge and saves the new or changed ones as drafts. */
async function saveCandidates(cands: Candidate[], src: SourceInfo): Promise<LearnResult> {
  const result: LearnResult = { created: [], duplicates: 0 };
  if (!cands.length) return result;
  const auto = await autoApprove();

  const texts = cands.map((c) => `${c.title}\n${c.statement}`);
  const vectors = await embedTexts(texts);
  const neighbours: Neighbour[][] = [];
  for (const v of vectors) {
    const { data } = await db().rpc("ai_similar_knowledge", { query_embedding: toPgVector(v), match_count: 4 });
    neighbours.push(((data ?? []) as Neighbour[]).filter((n) => n.similarity >= 0.45));
  }

  // Exact repeats are caught without a model call.
  const fps = cands.map((c) => fingerprint(c.statement));
  const { data: sameFp } = await db().from("ai_knowledge_items").select("id, fingerprint, status").in("fingerprint", fps).in("status", ["draft", "approved"]);
  const knownFp = new Set((sameFp ?? []).map((r) => r.fingerprint as string));

  const needJudge = cands.map((_, i) => !knownFp.has(fps[i]) && neighbours[i].length > 0);
  const relations = new Map<number, { relation: string; target_id: string; note: string }>();
  if (needJudge.some(Boolean)) {
    const prompt = cands
      .map((c, i) =>
        needJudge[i]
          ? `Candidate ${i}: ${c.title}: ${c.statement}${c.is_correction ? " (John corrected this)" : ""}\nExisting items:\n${neighbours[i]
              .map((n) => `  - id=${n.id} [${n.status}] ${n.title}: ${n.content}`)
              .join("\n")}`
          : "",
      )
      .filter(Boolean)
      .join("\n\n");
    const { output, usage } = await generateText({
      model: memoryModel(),
      output: Output.object({ schema: Relation }),
      instructions: RELATION_INSTRUCTIONS,
      prompt,
    });
    await logUsage("claude", MODEL_IDS.claude, "memory-relate", usage.inputTokens ?? 0, usage.outputTokens ?? 0);
    for (const r of output?.results ?? []) relations.set(r.index, r);
  }

  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (knownFp.has(fps[i])) {
      result.duplicates++;
      continue;
    }
    knownFp.add(fps[i]);
    const rel = relations.get(i) ?? { relation: "new", target_id: "", note: "" };
    const target = neighbours[i].find((n) => n.id === rel.target_id);
    if (rel.relation === "duplicate" && target) {
      result.duplicates++;
      continue;
    }
    const replaces = (rel.relation === "update" || rel.relation === "contradiction") && target ? target : null;
    const category = c.is_correction && !replaces ? "correction" : c.kind;
    const row = {
      category,
      title: c.title.slice(0, 160),
      content: c.statement,
      quote: c.quote || null,
      source: src.source,
      source_ref: src.sourceRef,
      source_at: new Date().toISOString(),
      conversation_id: src.conversationId,
      message_id: src.messageId,
      status: auto ? "approved" : "draft",
      approved_at: auto ? new Date().toISOString() : null,
      importance: replaces?.importance === "important" ? "important" : c.importance,
      supersedes: replaces?.id ?? null,
      conflict_note:
        [replaces ? (rel.relation === "contradiction" ? `Conflicts with “${replaces.title}”. ` : `Replaces “${replaces.title}”. `) + rel.note : null, c.reasoning ? `Why: ${c.reasoning}` : null]
          .filter(Boolean)
          .join(" ") || null,
      fingerprint: fps[i],
      embedding: toPgVector(vectors[i]),
    };
    const { data, error } = await db().from("ai_knowledge_items").insert(row).select("id").single();
    if (error) throw new Error(error.message);
    if (auto && replaces) {
      // The newer version wins; the old one moves to Outdated (Undo brings it back).
      const now = new Date().toISOString();
      await db()
        .from("ai_knowledge_items")
        .update({ status: "retired", superseded_by: data.id, valid_to: now, updated_at: now })
        .eq("id", replaces.id)
        .in("status", ["approved", "draft"]);
    }
    result.created.push({ id: data.id, title: row.title, relation: replaces ? rel.relation : "new", supersedes: replaces?.id ?? null });
  }
  return result;
}

function textOf(parts: unknown): string {
  return ((parts as { type: string; text?: string }[]) ?? [])
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("")
    .trim();
}

/**
 * Learn from whatever is new in a conversation since the last run.
 * Safe to call repeatedly: a conversation is only read once per message.
 */
export async function learnFromConversation(conversationId: string): Promise<LearnResult> {
  const { data: conv } = await db().from("ai_conversations").select("id, title, learned_upto").eq("id", conversationId).maybeSingle();
  if (!conv) return { created: [], duplicates: 0, skipped: "no conversation" };
  const { data: rows } = await db()
    .from("ai_messages")
    .select("id, role, parts, model_used, position, created_at")
    .eq("conversation_id", conversationId)
    .order("position", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true });
  const msgs = (rows ?? []).filter((r) => r.role === "user" || r.role === "assistant");
  const from = conv.learned_upto as number;
  if (msgs.length <= from) return { created: [], duplicates: 0, skipped: "nothing new" };

  // Claim this stretch so two runs never learn the same messages.
  const { data: claimed } = await db()
    .from("ai_conversations")
    .update({ learned_upto: msgs.length, learned_at: new Date().toISOString() })
    .eq("id", conversationId)
    .eq("learned_upto", from)
    .select("id");
  if (!claimed?.length) return { created: [], duplicates: 0, skipped: "already running" };

  const list: TranscriptMessage[] = msgs.map((m) => ({ role: m.role, text: textOf(m.parts), model: m.model_used }));
  const newUser = list.slice(from).filter((m) => m.role === "user").map((m) => m.text);
  if (!worthLearning(newUser)) return { created: [], duplicates: 0, skipped: "small talk" };

  const run = await startRun("extract", conversationId);
  try {
    const cands = await extract(transcript(list, from));
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    const res = await saveCandidates(cands, {
      source: "conversation",
      conversationId,
      messageId: lastUser?.id ?? null,
      sourceRef: conv.title as string,
    });
    await endRun(run, { candidates: cands.length, created: res.created.length, duplicates: res.duplicates });
    return res;
  } catch (e) {
    // Give the messages back so the daily run tries again.
    await db().from("ai_conversations").update({ learned_upto: from }).eq("id", conversationId).eq("learned_upto", msgs.length);
    const msg = e instanceof Error ? e.message : String(e);
    await endRun(run, {}, msg);
    throw e;
  }
}

/** John pressed "Correct" on a reply: learn the corrected version right away. */
export async function learnFromCorrection(conversationId: string, messageId: string, note: string): Promise<LearnResult> {
  const { data: conv } = await db().from("ai_conversations").select("title").eq("id", conversationId).maybeSingle();
  const { data: msg } = await db().from("ai_messages").select("parts, model_used").eq("id", messageId).maybeSingle();
  const answer = msg ? textOf(msg.parts) : "";
  const run = await startRun("correction", conversationId);
  try {
    const text = transcript(
      [
        { role: "assistant", text: answer || "(answer not found)", model: msg?.model_used },
        { role: "user", text: `That answer is wrong or incomplete. ${note}` },
      ],
      1,
      1,
    );
    let cands = await extract(text, "John is correcting the answer above. Output the correct knowledge with is_correction=true.");
    if (!cands.length)
      cands = [
        {
          kind: "correction",
          title: note.slice(0, 60),
          statement: note,
          quote: note,
          reasoning: "",
          importance: "normal",
          is_correction: true,
        },
      ];
    const res = await saveCandidates(cands, { source: "correction", conversationId, messageId, sourceRef: (conv?.title as string) ?? null });
    await endRun(run, { candidates: cands.length, created: res.created.length, duplicates: res.duplicates, note });
    return res;
  } catch (e) {
    await endRun(run, { note }, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** John answered a review question: learn from the answer. */
export async function learnFromAnswer(question: string, answer: string): Promise<LearnResult> {
  const run = await startRun("correction", null);
  try {
    const text = transcript(
      [
        { role: "assistant", text: question },
        { role: "user", text: answer },
      ],
      1,
      1,
    );
    let cands = await extract(text, "The assistant asked John a question to fill a gap in its memory. Learn from John's answer.");
    if (!cands.length)
      cands = [{ kind: "instruction", title: question.slice(0, 80), statement: `${question} John's answer: ${answer}`, quote: answer, reasoning: "", importance: "normal", is_correction: false }];
    const res = await saveCandidates(cands, { source: "clarification", conversationId: null, messageId: null, sourceRef: null });
    await endRun(run, { question, created: res.created.length });
    return res;
  } catch (e) {
    await endRun(run, { question }, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

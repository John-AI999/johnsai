import "server-only";
import { generateText, Output } from "ai";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import { memoryModel, MODEL_IDS } from "@/lib/ai/models";
import { logUsage } from "@/lib/ai/usage";
import { recall } from "./recall";
import { learnFromAnswer } from "./learn";
import { fingerprint } from "./text";
import { nextTopics, TOPICS, type TopicId } from "./topics";

/*
 * "Teach JohnsAI": JohnsAI asks John a few questions a day, topic by topic,
 * avoiding what it already knows and following up on vague answers. Each
 * answer goes through the same learner as chats and is remembered at once.
 */

const MAX_OPEN = 8;

async function counts() {
  const { data } = await db().from("ai_interview_questions").select("topic, status");
  const answered: Record<string, number> = {};
  const open: Record<string, number> = {};
  for (const r of data ?? []) {
    if (r.status === "answered") answered[r.topic] = (answered[r.topic] ?? 0) + 1;
    if (r.status === "open") open[r.topic] = (open[r.topic] ?? 0) + 1;
  }
  return { answered, open, openTotal: Object.values(open).reduce((a, b) => a + b, 0) };
}

/** Writes new questions (default 5) on the least-covered topics, or on one topic John picked. */
export async function generateQuestions(opts: { count?: number; topic?: TopicId } = {}) {
  const c = await counts();
  const want = Math.max(0, Math.min(opts.count ?? 5, MAX_OPEN - (opts.topic ? 0 : c.openTotal)));
  if (!want) return { created: 0, reason: "enough open questions" };
  const topics = opts.topic ? [opts.topic] : nextTopics(c.answered, c.open, Math.min(3, want));

  const context: string[] = [];
  for (const t of topics) {
    const meta = TOPICS.find((x) => x.id === t)!;
    const mem = await recall(meta.about, 10);
    const { data: past } = await db()
      .from("ai_interview_questions")
      .select("question, answer, status")
      .eq("topic", t)
      .order("created_at", { ascending: false })
      .limit(12);
    context.push(
      `TOPIC ${t} — ${meta.about}\nAlready known:\n${mem.block || "(nothing yet)"}\nAlready asked:\n${
        (past ?? []).map((p) => `- ${p.question}${p.answer ? `\n  John: ${p.answer}` : ` (${p.status})`}`).join("\n") || "(nothing yet)"
      }`,
    );
  }

  const { output, usage } = await generateText({
    model: memoryModel(),
    output: Output.object({
      schema: z.object({
        questions: z.array(
          z.object({
            topic: z.enum(TOPICS.map((t) => t.id) as [TopicId, ...TopicId[]]),
            question: z.string(),
            why: z.string().describe("One short line: what JohnsAI will do better once it knows this"),
          }),
        ),
      }),
    }),
    instructions: `MEMORY_INTERVIEW
You are JohnsAI, John Sachdeva's private assistant (John Tailor brand, Sesanova made-to-measure tailoring). You are getting to know how John works by asking him a few questions a day.

Write ${want} questions spread over the topics given. Good questions:
- ask about ONE thing, concrete and specific to his business ("When a customer's chest and waist measurements differ by less than 2 inches on a jacket, what do you want done?"), often as a short real-life scenario;
- can be answered in one to three sentences or 30 seconds of speaking;
- uncover rules, defaults, preferences, red lines and the reasons behind them;
- never repeat what is already known or already asked; follow up where an earlier answer was vague or opened a new thread;
- stay professional (no health, family or money questions about John himself).
Start simple on a topic with nothing known; get more detailed as knowledge grows.`,
    prompt: context.join("\n\n"),
  });
  await logUsage("claude", MODEL_IDS.claude, "memory-interview", usage.inputTokens ?? 0, usage.outputTokens ?? 0);

  let created = 0;
  for (const q of (output?.questions ?? []).slice(0, want)) {
    const { error } = await db()
      .from("ai_interview_questions")
      .insert({ topic: q.topic, question: q.question, why: q.why, fingerprint: fingerprint(q.question) });
    if (!error) created++;
  }
  return { created, topics };
}

/** John answered: learn from it right away. Safe to retry (a question is only learned once). */
export async function answerQuestion(id: string, answer: string, mode: "text" | "voice") {
  const { data: claimed } = await db()
    .from("ai_interview_questions")
    .update({ status: "answered", answer, answer_mode: mode, answered_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["open", "later", "skipped"])
    .select("question")
    .maybeSingle();
  if (!claimed) return { created: [], duplicates: 0, already: true };
  const res = await learnFromAnswer(claimed.question as string, answer);
  await db().from("ai_interview_questions").update({ learned_ids: res.created.map((c) => c.id) }).eq("id", id);
  return res;
}

export async function overview() {
  const c = await counts();
  const now = new Date().toISOString();
  const [{ data: open }, { data: recent }, { data: clar }] = await Promise.all([
    db()
      .from("ai_interview_questions")
      .select("id, topic, question, why, status, created_at")
      .or(`status.eq.open,and(status.eq.later,ask_after.lte.${now})`)
      .order("created_at", { ascending: true })
      .limit(20),
    db().from("ai_interview_questions").select("id, topic, question, answer, answered_at, learned_ids").eq("status", "answered").order("answered_at", { ascending: false }).limit(15),
    db().from("ai_clarifications").select("id", { count: "exact" }).eq("status", "open"),
  ]);
  return {
    open: open ?? [],
    recent: recent ?? [],
    answered: c.answered,
    reviewQuestions: clar?.length ?? 0,
  };
}

import "server-only";
import { generateText, Output } from "ai";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import { memoryModel, MODEL_IDS } from "@/lib/ai/models";
import { embedText, toPgVector } from "@/lib/ai/embeddings";
import { logUsage } from "@/lib/ai/usage";
import { systemInstructions } from "@/lib/ai/prompt";
import { notify } from "@/lib/notifications";
import { learnFromConversation } from "./learn";
import { memoryInstructions, recall } from "./recall";
import { fingerprint } from "./text";
import { generateQuestions } from "./interview";

/*
 * The daily learning cycle (run by n8n each morning):
 *  1. learn from any conversation the per-turn learner missed
 *  2. look for contradictions between approved items
 *  3. find knowledge gaps in yesterday's questions and write clarification questions
 *  4. test whether approved knowledge is actually applied in answers
 *  5. tell John what needs his attention
 */

async function usage(feature: string, u: { inputTokens?: number; outputTokens?: number }) {
  await logUsage("claude", MODEL_IDS.claude, feature, u.inputTokens ?? 0, u.outputTokens ?? 0);
}

async function addQuestion(q: { question: string; reason: string; kind: "gap" | "contradiction" | "unclear"; item_ids?: string[]; key: string }) {
  const { error } = await db()
    .from("ai_clarifications")
    .insert({ question: q.question, reason: q.reason, kind: q.kind, item_ids: q.item_ids ?? [], fingerprint: fingerprint(q.key) });
  return !error; // a duplicate fingerprint means it was asked before
}

/** 1. Catch up on conversations the per-turn learner did not finish. */
async function sweep(days = 3) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const { data } = await db().from("ai_conversations").select("id").gte("updated_at", since).order("updated_at", { ascending: false }).limit(30);
  let created = 0;
  const errors: string[] = [];
  for (const c of data ?? []) {
    try {
      created += (await learnFromConversation(c.id)).created.length;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { conversations: data?.length ?? 0, created, errors };
}

/** 2. Approved items that disagree with each other. */
async function contradictions() {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const { data: recent } = await db()
    .from("ai_knowledge_items")
    .select("id, title, content, embedding")
    .eq("status", "approved")
    .gte("updated_at", since)
    .not("embedding", "is", null)
    .limit(30);
  const pairs = new Map<string, { a: { id: string; title: string; content: string }; b: { id: string; title: string; content: string } }>();
  for (const it of recent ?? []) {
    const { data: near } = await db().rpc("ai_similar_knowledge", { query_embedding: it.embedding, match_count: 4 });
    for (const n of (near ?? []) as { id: string; title: string; content: string; status: string; similarity: number }[]) {
      if (n.id === it.id || n.status !== "approved" || n.similarity < 0.6) continue;
      const key = [it.id, n.id].sort().join(":");
      if (!pairs.has(key)) pairs.set(key, { a: it, b: n });
    }
  }
  if (!pairs.size) return { checked: 0, found: 0 };
  const list = [...pairs.entries()].slice(0, 15);
  const { output, usage: u } = await generateText({
    model: memoryModel(),
    output: Output.object({
      schema: z.object({
        conflicts: z.array(z.object({ pair: z.number().int(), question: z.string().describe("Short question asking John which version applies") })),
      }),
    }),
    instructions:
      "MEMORY_CONTRADICTIONS\nEach pair holds two approved items from John's memory. List only pairs that genuinely conflict (both cannot be true at once). For each, write one short question for John asking which applies, quoting both briefly.",
    prompt: list.map(([, p], i) => `Pair ${i}:\nA: ${p.a.title}: ${p.a.content}\nB: ${p.b.title}: ${p.b.content}`).join("\n\n"),
  });
  await usage("memory-contradictions", u);
  let found = 0;
  for (const c of output?.conflicts ?? []) {
    const entry = list[c.pair];
    if (!entry) continue;
    const [key, p] = entry;
    if (await addQuestion({ question: c.question, reason: `“${p.a.title}” and “${p.b.title}” disagree.`, kind: "contradiction", item_ids: [p.a.id, p.b.id], key })) found++;
  }
  return { checked: list.length, found };
}

/** 3. Questions John asked yesterday that memory could not answer. */
async function gaps() {
  const since = new Date(Date.now() - 864e5).toISOString();
  const { data } = await db().from("ai_messages").select("parts").eq("role", "user").gte("created_at", since).limit(60);
  const asked = (data ?? [])
    .map((m) => ((m.parts as { type: string; text?: string }[]) ?? []).filter((p) => p.type === "text").map((p) => p.text).join(" ").trim())
    .filter((t) => t.split(/\s+/).length >= 4);
  const uncovered: string[] = [];
  for (const q of asked.slice(0, 40)) {
    const { data: hits } = await db().rpc("ai_match_knowledge", { query_embedding: toPgVector(await embedText(q)), match_count: 1 });
    const best = ((hits ?? []) as { similarity: number }[])[0]?.similarity ?? 0;
    if (best < 0.35) uncovered.push(q);
  }
  if (!uncovered.length) return { asked: asked.length, uncovered: 0, questions: 0 };
  const { output, usage: u } = await generateText({
    model: memoryModel(),
    output: Output.object({
      schema: z.object({ questions: z.array(z.object({ question: z.string(), reason: z.string() })).max(3) }),
    }),
    instructions:
      "MEMORY_GAPS\nThese are questions John asked his assistant that its memory had nothing on. Ignore lookups (orders, emails, news) and one-off tasks. Where the question needed John's own rule, preference or way of working, write up to 3 short questions that would teach the assistant that rule. Return none if nothing qualifies.",
    prompt: uncovered.map((q, i) => `${i + 1}. ${q}`).join("\n"),
  });
  await usage("memory-gaps", u);
  let questions = 0;
  for (const q of output?.questions ?? []) if (await addQuestion({ question: q.question, reason: q.reason, kind: "gap", key: q.question })) questions++;
  return { asked: asked.length, uncovered: uncovered.length, questions };
}

/** 4. Recall tests: a new scenario for an approved item, answered the normal way, then judged. */
async function recallTests(max = 5) {
  const { data: items } = await db()
    .from("ai_knowledge_items")
    .select("id, title, content, importance, approved_at")
    .eq("status", "approved")
    .in("category", ["rule", "tailoring", "decision", "principle", "instruction", "preference", "correction", "business"])
    .order("importance", { ascending: false })
    .order("approved_at", { ascending: false })
    .limit(40);
  const { data: recentTests } = await db().from("ai_memory_tests").select("item_id").gte("run_at", new Date(Date.now() - 7 * 864e5).toISOString());
  const tested = new Set((recentTests ?? []).map((t) => t.item_id));
  const pick = (items ?? []).filter((i) => !tested.has(i.id)).slice(0, max);
  const results: { id: string; passed: boolean }[] = [];
  const base = await systemInstructions();
  for (const it of pick) {
    try {
      const { output: sc, usage: u1 } = await generateText({
        model: memoryModel(),
        output: Output.object({ schema: z.object({ question: z.string(), expected: z.string() }) }),
        instructions:
          "MEMORY_SCENARIO\nWrite one realistic question John might ask his assistant that can only be answered correctly by applying this knowledge to a NEW situation (different numbers or customer than the item mentions). Do not mention the rule itself. Also give the expected answer in one sentence.",
        prompt: `${it.title}: ${it.content}`,
      });
      await usage("memory-test", u1);
      if (!sc) continue;
      const mem = await recall(sc.question);
      const { text: answer, usage: u2 } = await generateText({
        model: memoryModel(),
        instructions: base + memoryInstructions(mem),
        prompt: sc.question,
      });
      await usage("memory-test", u2);
      const { output: verdict, usage: u3 } = await generateText({
        model: memoryModel(),
        output: Output.object({ schema: z.object({ passed: z.boolean(), notes: z.string() }) }),
        instructions:
          "MEMORY_JUDGE\nDid the answer apply John's knowledge correctly and reach the expected result? Minor wording differences are fine. Fail it if it contradicts the knowledge, ignores it, or invents a different rule.",
        prompt: `Knowledge: ${it.title}: ${it.content}\nQuestion: ${sc.question}\nExpected: ${sc.expected}\nAnswer: ${answer}`,
      });
      await usage("memory-test", u3);
      const passed = Boolean(verdict?.passed);
      await db().from("ai_memory_tests").insert({
        item_id: it.id,
        question: sc.question,
        expected: sc.expected,
        answer,
        passed,
        notes: `${verdict?.notes ?? ""}${mem.items.some((m) => m.id === it.id) ? "" : " (The item was not found by memory search for this question.)"}`.trim(),
        model: process.env.MODEL_MEMORY ?? MODEL_IDS.claude,
      });
      results.push({ id: it.id, passed });
    } catch (e) {
      console.error("recall test failed:", e instanceof Error ? e.message : e);
    }
  }
  return { tested: results.length, failed: results.filter((r) => !r.passed).length };
}

export async function dailyCycle() {
  const { data: run } = await db().from("ai_memory_runs").insert({ kind: "daily" }).select("id").single();
  const stats: Record<string, unknown> = {};
  const errors: string[] = [];
  const step = async <T,>(name: string, fn: () => Promise<T>) => {
    try {
      stats[name] = await fn();
    } catch (e) {
      errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  await step("sweep", sweep);
  await step("contradictions", contradictions);
  await step("gaps", gaps);
  await step("tests", () => recallTests());
  await step("interview", () => generateQuestions({ count: Number(process.env.TEACH_QUESTIONS_PER_DAY ?? 5) }));

  const { count: drafts } = await db().from("ai_knowledge_items").select("id", { count: "exact", head: true }).eq("status", "draft");
  const { count: learned } = await db()
    .from("ai_knowledge_items")
    .select("id", { count: "exact", head: true })
    .in("source", ["conversation", "correction", "clarification", "interview"])
    .gte("created_at", new Date(Date.now() - 864e5).toISOString());
  const { count: open } = await db().from("ai_clarifications").select("id", { count: "exact", head: true }).eq("status", "open");
  const t = stats.tests as { tested: number; failed: number } | undefined;
  stats.waiting = { drafts: drafts ?? 0, questions: open ?? 0, learnedLastDay: learned ?? 0 };

  const lines = [
    learned ? `${learned} new thing${learned === 1 ? "" : "s"} learned in the last day` : null,
    drafts ? `${drafts} waiting for your approval` : null,
    open ? `${open} question${open === 1 ? "" : "s"} to fill gaps or settle conflicts` : null,
    t?.tested ? `${t.tested} recall test${t.tested === 1 ? "" : "s"}: ${t.tested - t.failed} passed${t.failed ? `, ${t.failed} failed` : ""}` : null,
  ].filter(Boolean);
  if (lines.length)
    await notify({
      kind: "digest",
      title: "Memory review",
      summary: lines.join(". ") + ". Open Knowledge → Review.",
      priority: t?.failed ? "normal" : "low",
      category: "Memory",
      data: { url: "/knowledge?view=review" },
      source: "memory",
    }).catch((e) => errors.push(`notify: ${e instanceof Error ? e.message : e}`));

  // Today's questions go to John's phone (Teach JohnsAI).
  const { count: toAnswer } = await db().from("ai_interview_questions").select("id", { count: "exact", head: true }).eq("status", "open");
  if (toAnswer) {
    try {
      await notify({
        kind: "info",
        title: `${toAnswer} question${toAnswer === 1 ? "" : "s"} from JohnsAI`,
        summary: "A couple of minutes, by typing or speaking, so JohnsAI learns how you work. Open Teach JohnsAI.",
        priority: "low",
        category: "Teach JohnsAI",
        data: { url: "/teach" },
        source: "memory",
      });
      const { sendPush } = await import("@/lib/push");
      await sendPush({ title: `${toAnswer} questions from JohnsAI`, body: "Help JohnsAI learn how you work — about 2 minutes.", url: "/teach", tag: "teach" });
    } catch (e) {
      errors.push(`teach notify: ${e instanceof Error ? e.message : e}`);
    }
  }

  if (run) await db().from("ai_memory_runs").update({ finished_at: new Date().toISOString(), stats, error: errors.join("; ") || null }).eq("id", run.id);
  return { ...stats, errors };
}

/**
 * Builds John's profile and knowledge from his AI history.
 *
 *   pnpm import:history --chatgpt ./exports/chatgpt/conversations.json \
 *                       --claude  ./exports/claude/conversations.json \
 *                       --grok    ./exports/grok/export.json \
 *                       --memory  ./exports/memory-chatgpt.md --memory ./exports/memory-grok.md \
 *                       --rules   ./exports/tailoring-rules.md \
 *                       [--all] [--since 2025-01-01] [--limit 200] [--dry-run]
 *
 * Everything lands as DRAFT knowledge items. Nothing is used until John
 * approves it on the Knowledge page. Only John's own messages are read.
 * Run on the VM (it needs .env.local); exports never leave your infrastructure
 * except as the text sent to the extraction model.
 */
import { readFile } from "fs/promises";
import path from "path";
import { parseArgs } from "util";
import { createClient } from "@supabase/supabase-js";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import { cosineSimilarity, embedMany, generateText, Output } from "ai";
import { z } from "zod";
import { isWorkRelated, parseChatGPT, parseClaude, parseGeneric, toBatches, type Conversation } from "./lib/parse-history";

const { values: args } = parseArgs({
  options: {
    chatgpt: { type: "string", multiple: true },
    claude: { type: "string", multiple: true },
    grok: { type: "string", multiple: true },
    memory: { type: "string", multiple: true },
    rules: { type: "string", multiple: true },
    all: { type: "boolean", default: false },
    since: { type: "string" },
    limit: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

import type { LanguageModel } from "ai";
// Extraction model: Claude by default; GPT if the Anthropic key is missing or rejected.
let MODEL: LanguageModel = anthropic(process.env.MODEL_CLAUDE ?? "claude-sonnet-5-5");
const EMBED = openai.embeddingModel(process.env.MODEL_EMBEDDING ?? "text-embedding-3-small");

const Item = z.object({
  category: z.enum(["business", "role", "decision", "tailoring", "operations", "people", "problem", "communication", "rule", "other"]),
  title: z.string().describe("Short label, max 10 words"),
  content: z.string().describe("The fact, in one or two plain sentences, written about John in the third person"),
  quote: z.string().nullable().describe("John's exact words supporting this (under 40 words), or null"),
  date: z.string().nullable().describe("YYYY-MM-DD of the message it came from, if known"),
  unsure: z.boolean().describe("true if this is an inference, ambiguous, or may be outdated"),
  rule: z
    .object({
      type: z.enum(["range", "diff", "required", "history"]),
      field: z.string().nullable(),
      a: z.string().nullable(),
      b: z.string().nullable(),
      min: z.number().nullable(),
      max: z.number().nullable(),
      minDiff: z.number().nullable(),
      maxDiff: z.number().nullable(),
      maxChange: z.number().nullable(),
      fields: z.array(z.string()).nullable(),
      garment: z.string().nullable(),
      severity: z.enum(["flag", "escalate"]).nullable(),
    })
    .nullable()
    .describe("Only for category 'rule' with explicit numbers John stated; otherwise null"),
});
const Extraction = z.object({ items: z.array(Item) });
type ExtractedItem = z.infer<typeof Item> & { source: string; source_ref: string };

const SCOPE = `Extract ONLY professional knowledge about John (John Sachdeva) and his businesses: the John Tailor brand, Sesanova, made-to-measure tailoring.
Categories:
- business: what the businesses are, products, customers (generically), markets, scale, goals
- role: John's role and how he makes decisions
- decision: business decisions he made and why
- tailoring: measurements (body vs finished garment), measurement order, proportions, fits, construction, alterations, corrections, fabrics, garment codes, factory instructions, exceptions
- rule: a tailoring or order rule stated with explicit numbers or must/never wording (e.g. "trouser waist must be at least X")
- operations: orders, production, factory, quality problems, remakes, systems and tools
- people: staff, suppliers, factory, partners — name and role ONLY
- problem: recurring business problems
- communication: how he likes things written and communicated at work

Hard rules:
- Use ONLY what John himself wrote. Never treat a suggestion from an AI as John's view.
- EXCLUDE anything personal: family, health, money/finances, private life, politics, religion, personal opinions unrelated to the business.
- EXCLUDE customer names, phone numbers, emails, addresses. Refer to customers generically.
- Do not invent numbers. A "rule" object only when John gave the numbers.
- Merge repeats into one item. Prefer fewer, solid items over many weak ones.
- If nothing qualifies, return an empty list.`;

async function extractFrom(text: string, context: string): Promise<z.infer<typeof Item>[]> {
  const { output } = await generateText({
    model: MODEL,
    output: Output.object({ schema: Extraction }),
    instructions: SCOPE,
    prompt: `${context}\n\n--- JOHN'S MESSAGES ---\n${text}`,
  });
  return output.items;
}

function cleanRule(r: z.infer<typeof Item>["rule"]) {
  if (!r) return null;
  const o: Record<string, unknown> = { type: r.type };
  for (const [k, v] of Object.entries(r)) if (k !== "type" && v !== null && !(Array.isArray(v) && v.length === 0)) o[k] = v;
  return o;
}

async function loadJson(p: string) {
  return JSON.parse(await readFile(p, "utf8"));
}

/** Checks both API keys up front so a bad key is named clearly, before any work is done. */
async function checkKeys() {
  const problems: string[] = [];
  const a = process.env.ANTHROPIC_API_KEY?.trim();
  if (!a) problems.push("ANTHROPIC_API_KEY is empty in .env.local");
  else {
    const r = await fetch(`${process.env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com/v1"}/models`, {
      headers: { "x-api-key": a, "anthropic-version": "2023-06-01" },
    }).catch((e) => e as Error);
    if (r instanceof Error) problems.push(`Could not reach Anthropic: ${r.message}`);
    else if (r.status === 401) problems.push("ANTHROPIC_API_KEY was rejected by Anthropic (invalid key). Create one at console.anthropic.com → API keys.");
    else if (!r.ok) problems.push(`Anthropic answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  const o = process.env.OPENAI_API_KEY?.trim();
  if (!o) problems.push("OPENAI_API_KEY is empty in .env.local (needed to merge duplicates)");
  else {
    const r = await fetch(`${process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"}/models`, {
      headers: { authorization: `Bearer ${o}` },
    }).catch((e) => e as Error);
    if (r instanceof Error) problems.push(`Could not reach OpenAI: ${r.message}`);
    else if (r.status === 401) problems.push("OPENAI_API_KEY was rejected by OpenAI (invalid key). Create one at platform.openai.com → API keys.");
    else if (!r.ok) problems.push(`OpenAI answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  const anthropicBad = problems.find((p) => p.includes("ANTHROPIC") || p.includes("Anthropic"));
  const openaiBad = problems.find((p) => p.includes("OPENAI") || p.includes("OpenAI"));
  if (openaiBad) throw new Error(`API key check failed:\n- ${problems.join("\n- ")}`);
  if (anthropicBad) {
    MODEL = openai(process.env.MODEL_GPT ?? "gpt-6.2-sol");
    console.warn(`Note: ${anthropicBad}\nUsing GPT for extraction instead.`);
  } else console.log("API keys OK. Using Claude for extraction.");
}

async function main() {
  await checkKeys();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Run with: node --env-file=.env.local … (needs Supabase URL and service key)");
  const db = createClient(url, key, { auth: { persistSession: false } });

  // 1. Load conversations
  const convs: Conversation[] = [];
  for (const p of args.chatgpt ?? []) convs.push(...parseChatGPT(await loadJson(p)));
  for (const p of args.claude ?? []) convs.push(...parseClaude(await loadJson(p)));
  for (const p of args.grok ?? []) convs.push(...parseGeneric(await loadJson(p), "grok"));

  let selected = args.all ? convs : convs.filter(isWorkRelated);
  if (args.since) selected = selected.filter((c) => !c.date || c.date >= args.since!);
  selected.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  if (args.limit) selected = selected.slice(0, Number(args.limit));
  console.log(`Conversations: ${convs.length} found, ${selected.length} selected (work-related${args.all ? " filter off" : ""}).`);

  const found: ExtractedItem[] = [];

  // 2. Conversations → items
  let n = 0;
  for (const c of selected) {
    n++;
    for (const batch of toBatches(c)) {
      try {
        const items = await extractFrom(batch, `Source: ${c.source} conversation "${c.title}" (${c.date ?? "undated"}).`);
        found.push(...items.map((i) => ({ ...i, source: `import_${c.source}`, source_ref: c.title.slice(0, 120) })));
      } catch (e) {
        console.warn(`  ! ${c.title}: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (n % 10 === 0) console.log(`  ${n}/${selected.length} conversations, ${found.length} candidate items`);
  }

  // 3. Memory answers and rule files (plain text written by/for John)
  for (const p of args.memory ?? []) {
    const text = await readFile(p, "utf8");
    const items = await extractFrom(
      text.slice(0, 60000),
      `Source: an AI assistant's summary of what it remembers about John (${path.basename(p)}). Treat statements as John's only if they describe what John said or did; mark anything vague as unsure.`,
    );
    console.log(`  ${path.basename(p)}: ${items.length} items`);
    found.push(...items.map((i) => ({ ...i, source: "memory_dump", source_ref: path.basename(p) })));
  }
  for (const p of args.rules ?? []) {
    const text = await readFile(p, "utf8");
    const items = await extractFrom(
      text.slice(0, 60000),
      `Source: John's own tailoring rules document (${path.basename(p)}). Every rule here is John's. Use category 'rule' with a rule object when numbers are given, otherwise 'tailoring'.`,
    );
    found.push(...items.map((i) => ({ ...i, source: "manual", source_ref: path.basename(p) })));
  }

  console.log(`Candidate items: ${found.length}`);
  if (!found.length) return;

  // 4. De-duplicate near-identical items
  const vectors: number[][] = [];
  for (let i = 0; i < found.length; i += 64) {
    const { embeddings } = await embedMany({ model: EMBED, values: found.slice(i, i + 64).map((f) => `${f.title}\n${f.content}`) });
    vectors.push(...embeddings);
  }
  const keep: number[] = [];
  for (let i = 0; i < found.length; i++) {
    if (!keep.some((j) => cosineSimilarity(vectors[i], vectors[j]) > 0.93)) keep.push(i);
  }
  const unique = keep.map((i) => found[i]);
  console.log(`After de-duplication: ${unique.length}`);

  if (args["dry-run"]) {
    for (const u of unique) console.log(`- [${u.category}] ${u.title}: ${u.content}${u.unsure ? " (unsure)" : ""}`);
    return;
  }

  // 5. Save as drafts
  const rows = unique.map((u) => ({
    category: u.category,
    title: u.title.slice(0, 160),
    content: u.content,
    quote: u.quote,
    source: u.source,
    source_ref: u.source_ref,
    source_date: u.date && /^\d{4}-\d{2}-\d{2}$/.test(u.date) ? u.date : null,
    confidence: u.unsure ? "unsure" : "normal",
    rule: u.category === "rule" ? cleanRule(u.rule) : null,
    status: "draft",
  }));
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await db.from("ai_knowledge_items").insert(rows.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
  console.log(`Saved ${rows.length} draft items. John can review them on the Knowledge page.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

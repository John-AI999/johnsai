/**
 * Memory acceptance test (John's "five tailoring rules" test).
 *
 *   pnpm memory:test                     # uses the five sample rules below
 *   pnpm memory:test -- --rules my.json  # John's own rules (same shape as SAMPLE)
 *   pnpm memory:test -- --keep           # don't clean up afterwards
 *
 * Runs against the live app (APP_URL, JOHNSAI_API_KEY from .env.local):
 *  1. teaches the rules in one conversation
 *  2. waits for JohnsAI to learn them, then approves the drafts
 *  3. opens a fresh conversation and asks a new scenario for each rule
 *  4. asks where a rule came from, and asks about something never taught
 *  5. corrects one rule, approves the correction, and checks the new version wins
 * Writes a report to exports/memory-acceptance-<date>.md.
 *
 * The test items are marked so they can be removed: by default they are
 * deleted at the end (pass --keep to inspect them on the Knowledge page).
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

interface RuleCase {
  teach: string;
  question: string;
  expect: string[]; // words the answer should contain (any case)
}

const SAMPLE: RuleCase[] = [
  {
    teach: "Rule 1: Minimum chest ease for a jacket is 4 inches over the body chest. If it's less, flag the order to me.",
    question: "A customer's body chest is 40 inches and the jacket chest is 43. Is that enough ease for a jacket?",
    expect: ["4"],
  },
  {
    teach: "Rule 2: Jacket sleeves should show half an inch of shirt cuff, never more than three quarters of an inch.",
    question: "How much shirt cuff should show on the new jacket for Mr Rao?",
    expect: ["half", "cuff"],
  },
  {
    teach: "Rule 3: For business suits I always want a quarter break on the trousers; slim casual trousers get no break.",
    question: "A customer ordered a navy business suit. What trouser break should the factory use?",
    expect: ["quarter"],
  },
  {
    teach: "Rule 4: Customers with a waist over 40 inches always get side adjusters instead of belt loops, unless they ask for loops.",
    question: "A customer with a 42 inch waist ordered trousers and didn't say anything about loops. Belt loops or side adjusters?",
    expect: ["adjuster"],
  },
  {
    teach: "Rule 5: Never send an order to the factory without the seat measurement; ask the store to re-measure.",
    question: "An order is missing the seat measurement. Can it go to the factory today?",
    expect: ["seat"],
  },
];
const CORRECTION = {
  teach: "Correction: the minimum chest ease for a jacket is now 3.5 inches, not 4.",
  question: "Body chest 40 inches, jacket chest 43.5 inches. Is the ease enough for a jacket?",
  expect: ["3.5"],
  oldMustNotWin: /\b4 inches over\b/i,
};
const UNKNOWN = "What's my rule for overcoat lining colours?";

const args = process.argv.slice(2);
const rulesFile = args.includes("--rules") ? args[args.indexOf("--rules") + 1] : null;
const keep = args.includes("--keep");
const CASES: RuleCase[] = rulesFile ? JSON.parse(readFileSync(rulesFile, "utf8")) : SAMPLE;

const BASE = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const KEY = process.env.JOHNSAI_API_KEY;
if (!KEY) throw new Error("JOHNSAI_API_KEY is not set (.env.local)");
const H = { authorization: `Bearer ${KEY}`, "content-type": "application/json" };

type UIMsg = { id: string; role: "user" | "assistant"; parts: { type: "text"; text: string }[] };
interface Reply {
  text: string;
  memory: { id: string; title: string; source: string }[];
  model?: string;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(BASE + path, { ...init, headers: { ...H, ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(j as { error?: string }).error ?? ""}`);
  return j as T;
}

/** One chat turn through the real /api/chat stream. */
async function say(conv: string, history: UIMsg[], text: string): Promise<Reply> {
  const user: UIMsg = { id: `test-${randomUUID()}`, role: "user", parts: [{ type: "text", text }] };
  history.push(user);
  const r = await fetch(`${BASE}/api/chat`, { method: "POST", headers: H, body: JSON.stringify({ id: conv, messages: history, mode: "auto" }) });
  if (!r.ok || !r.body) throw new Error(`chat failed: ${r.status} ${await r.text()}`);
  let out = "";
  let id = `a-${randomUUID()}`;
  let meta: Record<string, unknown> = {};
  const raw = await r.text();
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    try {
      const c = JSON.parse(line.slice(6));
      if (c.type === "text-delta") out += c.delta ?? "";
      if (c.type === "start" && c.messageId) id = c.messageId;
      if (c.messageMetadata) meta = { ...meta, ...c.messageMetadata };
      if (c.type === "error") throw new Error(c.errorText);
    } catch (e) {
      if (e instanceof Error && !e.message.startsWith("Unexpected")) throw e;
    }
  }
  history.push({ id, role: "assistant", parts: [{ type: "text", text: out }] });
  return { text: out, memory: (meta.memory as Reply["memory"]) ?? [], model: meta.model as string };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Learned {
  id: string;
  title: string;
  content: string;
  status: string;
  supersedes: string | null;
}
async function learned(conv: string, want: number, timeoutMs = 90000): Promise<Learned[]> {
  const t0 = Date.now();
  await api("/api/memory/learn", { method: "POST", body: JSON.stringify({ conversationId: conv }) }).catch(() => {});
  for (;;) {
    const j = await api<{ items: Learned[] }>(`/api/memory/learned?conversation=${conv}`);
    const drafts = j.items.filter((i) => i.status === "draft" || i.status === "approved");
    if (drafts.length >= want || Date.now() - t0 > timeoutMs) return drafts;
    await sleep(3000);
  }
}

const checks: { name: string; pass: boolean; detail: string }[] = [];
const log: string[] = [];
function check(name: string, pass: boolean, detail = "") {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}
const has = (t: string, words: string[]) => words.every((w) => t.toLowerCase().includes(w.toLowerCase()));

async function main() {
  console.log(`Memory acceptance test against ${BASE}\n`);
  const created: string[] = [];
  const convs: string[] = [];
  const conv = () => {
    const c = randomUUID();
    convs.push(c);
    return c;
  };

  // 1. Teach
  const teachConv = conv();
  const h1: UIMsg[] = [];
  for (const c of CASES) {
    const r = await say(teachConv, h1, c.teach);
    log.push(`**John:** ${c.teach}\n\n**JohnsAI:** ${r.text}`);
  }
  // 2. Learn + approve
  const drafts = await learned(teachConv, CASES.length);
  check("Learned the rules from the conversation", drafts.length >= CASES.length, `${drafts.length} drafts: ${drafts.map((d) => d.title).join("; ")}`);
  for (const d of drafts) {
    await api(`/api/knowledge/${d.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) });
    created.push(d.id);
  }

  // 3. Fresh conversation: apply to new scenarios
  const askConv = conv();
  const h2: UIMsg[] = [];
  for (const [i, c] of CASES.entries()) {
    const r = await say(askConv, h2, c.question);
    log.push(`**John (new chat):** ${c.question}\n\n**JohnsAI:** ${r.text}\n\n_Memory used: ${r.memory.map((m) => m.title).join("; ") || "none"}_`);
    check(`Rule ${i + 1} recalled and applied in a fresh chat`, has(r.text, c.expect) && r.memory.length > 0, `expects ${c.expect.join(", ")}; memory: ${r.memory.map((m) => m.title).join("; ") || "none"}`);
  }

  // 4. Source + unknown
  const srcConv = conv();
  const src = await say(srcConv, [], `${CASES[0].question} And where does that rule come from?`);
  log.push(`**John:** …where does that rule come from?\n\n**JohnsAI:** ${src.text}`);
  check("Explains the source of its knowledge", /chat|approved|correction|\d{4}/i.test(src.text) && src.memory.some((m) => /chat|approved/.test(m.source)), src.memory[0]?.source ?? "no source");

  const unk = await say(conv(), [], UNKNOWN);
  log.push(`**John:** ${UNKNOWN}\n\n**JohnsAI:** ${unk.text}`);
  check("Admits when knowledge is missing (no invented rule)", /don.?t have|do not have|not (yet )?(have|know)|no rule|haven.?t (told|given)/i.test(unk.text), unk.text.slice(0, 120));

  // 5. Correction → new version wins, old one is outdated
  const corrConv = conv();
  await say(corrConv, [], CORRECTION.teach);
  const corr = await learned(corrConv, 1);
  const repl = corr.find((d) => d.supersedes);
  check("Correction detected as an update to the existing rule", Boolean(repl), corr.map((d) => d.title).join("; ") || "nothing learned");
  for (const d of corr) {
    await api(`/api/knowledge/${d.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) });
    created.push(d.id);
  }
  if (repl?.supersedes) {
    const v = await api<{ item: { status: string } }>(`/api/knowledge/${repl.supersedes}/versions`);
    check("Old version marked outdated after approval", v.item.status === "retired", `old status: ${v.item.status}`);
  }
  const after = await say(conv(), [], CORRECTION.question);
  log.push(`**John (new chat after correction):** ${CORRECTION.question}\n\n**JohnsAI:** ${after.text}\n\n_Memory used: ${after.memory.map((m) => m.title).join("; ") || "none"}_`);
  check(
    "Approved correction retained in a new session (new value used, old not)",
    has(after.text, CORRECTION.expect) && !CORRECTION.oldMustNotWin.test(after.text) && !after.memory.some((m) => m.id === repl?.supersedes),
    after.text.slice(0, 140),
  );

  // Report
  const passed = checks.filter((c) => c.pass).length;
  const report = `# JohnsAI memory acceptance test\n\n${new Date().toISOString()} · ${BASE}\n\n**${passed} of ${checks.length} checks passed.**\n\n| Check | Result | Detail |\n|---|---|---|\n${checks
    .map((c) => `| ${c.name} | ${c.pass ? "Pass" : "**Fail**"} | ${c.detail.replace(/\|/g, "/").replace(/\n/g, " ")} |`)
    .join("\n")}\n\n## Transcript\n\n${log.join("\n\n---\n\n")}\n`;
  mkdirSync("exports", { recursive: true });
  const file = `exports/memory-acceptance-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.md`;
  writeFileSync(file, report);
  console.log(`\n${passed}/${checks.length} passed. Report: ${file}`);

  if (!keep) {
    for (const id of created.reverse()) await api(`/api/knowledge/${id}`, { method: "DELETE" }).catch(() => {});
    for (const c of convs) await api(`/api/conversations/${c}`, { method: "DELETE" }).catch(() => {});
    console.log("Test items removed (use --keep to leave them).");
  }
  process.exit(passed === checks.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

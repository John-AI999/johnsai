"use client";

import { useCallback, useEffect, useState } from "react";

interface Question {
  id: string;
  question: string;
  reason: string | null;
  kind: "gap" | "contradiction" | "unclear";
  item_ids: string[];
  created_at: string;
}
interface Test {
  id: string;
  item_id: string;
  question: string;
  expected: string;
  answer: string | null;
  passed: boolean | null;
  notes: string | null;
  run_at: string;
}
interface Review {
  questions: Question[];
  tests: Test[];
  lastDaily: { started_at: string; finished_at: string | null; stats: Record<string, unknown>; error: string | null } | null;
  refs: Record<string, { id: string; title: string; content: string; status: string }>;
  error?: string;
}
const when = (d?: string | null) => (d ? new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/** Knowledge → Questions & tests: what the daily learning cycle found. */
export function MemoryReview() {
  const [r, setR] = useState<Review | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/memory/review");
    setR(await res.json());
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function answer(q: Question, dismiss = false, keep?: string) {
    setBusy(q.id);
    setMsg(null);
    const res = await fetch(`/api/memory/clarifications/${q.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(keep ? { keep } : dismiss ? { dismiss: true } : { answer: answers[q.id] ?? "" }),
    });
    const j = await res.json();
    setBusy(null);
    if (!res.ok) return setMsg(j.error ?? "Could not save");
    if (keep) setMsg("Done. The other version is now marked outdated.");
    else if (!dismiss) setMsg(j.created?.length ? `Saved ${j.created.length} item${j.created.length === 1 ? "" : "s"} to approve under “To approve”.` : "Saved.");
    load();
  }

  if (!r) return <p className="text-sm text-ink-3">Loading…</p>;
  if (r.error) return <p className="rounded bg-bad-soft p-3 text-sm text-bad">{r.error}</p>;
  const stats = r.lastDaily?.stats as { tests?: { tested: number; failed: number } } | undefined;

  return (
    <div className="space-y-6">
      <p className="text-sm text-ink-2">
        Each morning JohnsAI reviews what it learned, looks for gaps and conflicts, and tests whether it applies your approved knowledge.
        {r.lastDaily ? ` Last review: ${when(r.lastDaily.started_at)}.` : " It hasn't run yet."}
        {r.lastDaily?.error ? <span className="text-warn"> Some steps failed: {r.lastDaily.error}</span> : null}
      </p>
      {msg && <p className="rounded bg-ok-soft p-2 text-sm text-ok">{msg}</p>}

      <section>
        <h2 className="font-serif text-lg font-semibold">Questions for you</h2>
        {r.questions.length === 0 && <p className="mt-2 text-sm text-ink-3">No open questions.</p>}
        <div className="mt-3 space-y-3">
          {r.questions.map((q) => (
            <article key={q.id} className="rounded-xl border border-rule bg-card p-4">
              <div className="text-xs text-ink-3">
                {q.kind === "contradiction" ? "Conflict in memory" : q.kind === "gap" ? "Gap in memory" : "Unclear"} · {when(q.created_at)}
              </div>
              <p className="mt-1 font-medium">{q.question}</p>
              {q.reason && <p className="mt-1 text-sm text-ink-2">{q.reason}</p>}
              {q.item_ids.map((id) =>
                r.refs[id] ? (
                  <div key={id} className="mt-1.5 flex items-start justify-between gap-2 rounded bg-paper-2 px-2 py-1.5 text-xs text-ink-2">
                    <span>
                      {r.refs[id].title}: {r.refs[id].content}
                    </span>
                    {q.kind === "contradiction" && r.refs[id].status === "approved" && (
                      <button disabled={busy === q.id} onClick={() => answer(q, false, id)} className="shrink-0 rounded border border-rule bg-card px-2 py-0.5 text-ink hover:border-accent">
                        Keep this
                      </button>
                    )}
                  </div>
                ) : null,
              )}
              <textarea
                rows={2}
                value={answers[q.id] ?? ""}
                onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                placeholder={q.kind === "contradiction" ? "Or explain (e.g. when each applies) — it becomes a draft you approve" : "Your answer — it becomes a draft you approve"}
                className="mt-3 w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm"
              />
              <div className="mt-2 flex gap-2 text-sm">
                <button
                  disabled={busy === q.id || !(answers[q.id] ?? "").trim()}
                  onClick={() => answer(q)}
                  className="rounded-md bg-ink px-3 py-1 text-paper disabled:opacity-40"
                >
                  {busy === q.id ? "Saving…" : "Answer"}
                </button>
                <button disabled={busy === q.id} onClick={() => answer(q, true)} className="rounded-md border border-rule px-3 py-1 text-ink-2">
                  Dismiss
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section>
        <h2 className="font-serif text-lg font-semibold">Recall tests</h2>
        <p className="mt-1 text-sm text-ink-2">
          New situations, answered the normal way, to check your approved knowledge is applied.
          {stats?.tests ? ` Last run: ${stats.tests.tested - stats.tests.failed} of ${stats.tests.tested} passed.` : ""}
        </p>
        {r.tests.length === 0 && <p className="mt-2 text-sm text-ink-3">No tests yet.</p>}
        <div className="mt-3 space-y-2">
          {r.tests.map((t) => (
            <details key={t.id} className="rounded-xl border border-rule bg-card p-3 text-sm">
              <summary className="cursor-pointer">
                <span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-medium ${t.passed ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}>
                  {t.passed ? "Passed" : "Failed"}
                </span>
                {t.question}
              </summary>
              <div className="mt-2 space-y-1 text-ink-2">
                {r.refs[t.item_id] && <p className="text-xs text-ink-3">Testing: {r.refs[t.item_id].title}</p>}
                <p>
                  <span className="font-medium text-ink">Expected:</span> {t.expected}
                </p>
                <p className="whitespace-pre-wrap">
                  <span className="font-medium text-ink">Answer:</span> {t.answer}
                </p>
                {t.notes && <p className="text-xs">{t.notes}</p>}
              </div>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/Shell";
import { VoiceButton } from "@/components/VoiceButton";
import { Speaker, unlockAudio } from "@/components/voice/audio";
import { TOPICS, TOPIC_LABEL, type TopicId } from "@/lib/memory/topics";

interface Q {
  id: string;
  topic: string;
  question: string;
  why: string | null;
}
interface Answered {
  id: string;
  topic: string;
  question: string;
  answer: string;
  answered_at: string;
  learned_ids: string[];
}
interface Overview {
  open: Q[];
  recent: Answered[];
  answered: Record<string, number>;
  reviewQuestions: number;
  error?: string;
}

/**
 * Teach JohnsAI: JohnsAI asks, John answers by typing or speaking.
 * Each answer is remembered at once (Knowledge → Approved).
 */
export default function TeachPage() {
  const [d, setD] = useState<Overview | null>(null);
  const [answer, setAnswer] = useState("");
  const [spoken, setSpoken] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [learned, setLearned] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [topic, setTopic] = useState<TopicId | "">("");
  const speaker = useMemo(() => new Speaker(), []);
  const box = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/interview", { cache: "no-store" });
    setD(await r.json());
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    return () => speaker.stop();
  }, [load, speaker]);

  const q = d?.open[0];

  async function send(body: Record<string, unknown>, label: string) {
    if (!q) return;
    setBusy(label);
    setErr(null);
    speaker.stop();
    const r = await fetch(`/api/interview/${q.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) return setErr(j.error ?? "Could not save");
    setLearned(body.answer ? ((j.created ?? []) as { title: string }[]).map((c) => c.title) : null);
    setAnswer("");
    setSpoken(false);
    await load();
    box.current?.focus();
  }

  async function more() {
    setBusy("more");
    setErr(null);
    const r = await fetch("/api/interview/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(topic ? { topic, count: 3 } : { count: 5 }),
    });
    const j = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) return setErr(j.error ?? "Could not get questions");
    await load();
  }

  const totalAnswered = Object.values(d?.answered ?? {}).reduce((a, b) => a + b, 0);

  return (
    <div>
      <PageHeader
        title="Teach JohnsAI"
        subtitle="A few questions a day so JohnsAI learns how you work. Type or speak your answer — it remembers straight away and uses it in every chat."
      />
      <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 md:px-8">
        {d?.error && <p className="rounded-lg bg-bad-soft p-3 text-sm text-bad">{d.error}</p>}
        {err && <p className="rounded-lg bg-bad-soft p-3 text-sm text-bad">{err}</p>}
        {!d && <p className="text-sm text-ink-3">Loading…</p>}

        {learned && (
          <p className="rounded-lg bg-ok-soft p-3 text-sm text-ok">
            {learned.length ? `Remembered: ${learned.join("; ")}.` : "Thanks — noted. Nothing new to remember from that one."}
          </p>
        )}

        {d && q && (
          <section className="rounded-2xl border border-rule bg-card p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2 text-xs text-ink-3">
              <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent">{TOPIC_LABEL[q.topic] ?? q.topic}</span>
              <span>
                {d.open.length} question{d.open.length === 1 ? "" : "s"} waiting
              </span>
            </div>
            <h2 className="mt-3 font-serif text-xl leading-snug font-semibold">{q.question}</h2>
            {q.why && <p className="mt-1 text-sm text-ink-3">{q.why}</p>}
            <button
              onClick={() => {
                unlockAudio();
                speaker.say(q.question);
              }}
              className="mt-2 text-xs text-ink-2 underline hover:text-ink"
            >
              Read it to me
            </button>

            <div className="mt-4 flex items-end gap-2 rounded-xl border border-rule bg-paper p-2 focus-within:border-accent">
              <textarea
                ref={box}
                rows={3}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="Your answer — or tap the mic and speak"
                className="min-h-16 flex-1 resize-none bg-transparent px-1 py-1 text-[15px] focus:outline-none"
              />
              <VoiceButton
                disabled={Boolean(busy)}
                onText={(t) => {
                  setSpoken(true);
                  setAnswer((cur) => (cur ? `${cur} ${t}` : t));
                }}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              <button
                disabled={!answer.trim() || Boolean(busy)}
                onClick={() => send({ answer, mode: spoken ? "voice" : "text" }, "answer")}
                className="rounded-full bg-accent px-4 py-1.5 font-medium text-accent-ink disabled:opacity-40"
              >
                {busy === "answer" ? "Learning…" : "Save answer"}
              </button>
              <button disabled={Boolean(busy)} onClick={() => send({ later: true }, "later")} className="rounded-full border border-rule px-3 py-1.5 text-ink-2 hover:text-ink">
                Ask me tomorrow
              </button>
              <button disabled={Boolean(busy)} onClick={() => send({ skip: true }, "skip")} className="rounded-full px-3 py-1.5 text-ink-3 hover:text-ink">
                Not relevant
              </button>
            </div>
          </section>
        )}

        {d && !q && (
          <section className="rounded-2xl border border-dashed border-rule p-6 text-center">
            <p className="font-medium">No questions waiting.</p>
            <p className="mt-1 text-sm text-ink-2">New ones arrive each morning. Want some now?</p>
          </section>
        )}

        {d && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select value={topic} onChange={(e) => setTopic(e.target.value as TopicId | "")} className="rounded-lg border border-rule bg-card px-2 py-1.5">
              <option value="">Any topic</option>
              {TOPICS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <button onClick={more} disabled={Boolean(busy)} className="rounded-lg border border-rule bg-card px-3 py-1.5 text-ink-2 hover:text-ink disabled:opacity-50">
              {busy === "more" ? "Thinking of questions…" : "Ask me more"}
            </button>
            {d.reviewQuestions > 0 && (
              <a href="/knowledge?view=review" className="ml-auto text-ink-2 underline">
                {d.reviewQuestions} question{d.reviewQuestions === 1 ? "" : "s"} from the memory review
              </a>
            )}
          </div>
        )}

        {d && (
          <section>
            <h3 className="text-sm font-medium text-ink-2">What JohnsAI knows so far ({totalAnswered} {totalAnswered === 1 ? "answer" : "answers"})</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {TOPICS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTopic(t.id)}
                  title={t.about}
                  className={`rounded-full border px-2.5 py-1 text-xs ${topic === t.id ? "border-accent text-ink" : "border-rule text-ink-2"} ${
                    (d.answered[t.id] ?? 0) === 0 ? "bg-paper" : "bg-card"
                  }`}
                >
                  {t.label} <span className="opacity-60">{d.answered[t.id] ?? 0}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {d && d.recent.length > 0 && (
          <section>
            <h3 className="text-sm font-medium text-ink-2">Recent answers</h3>
            <ul className="mt-2 space-y-2">
              {d.recent.map((a) => (
                <li key={a.id} className="rounded-xl border border-rule bg-card p-3 text-sm">
                  <p className="text-ink-3">{a.question}</p>
                  <p className="mt-1">{a.answer}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

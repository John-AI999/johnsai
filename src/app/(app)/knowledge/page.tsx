"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/Shell";
import { MemoryReview } from "@/components/memory/MemoryReview";
import { ItemHistory } from "@/components/memory/ItemHistory";

const CATEGORIES = [
  ["business", "Business"],
  ["role", "Role & decisions style"],
  ["decision", "Decisions"],
  ["tailoring", "Tailoring knowledge"],
  ["rule", "Order rules"],
  ["operations", "Operations"],
  ["people", "People"],
  ["problem", "Recurring problems"],
  ["communication", "Communication"],
  ["preference", "Working preferences"],
  ["principle", "Decision principles"],
  ["instruction", "Standing instructions"],
  ["technical", "Technical"],
  ["correction", "Corrections"],
  ["feedback", "Feedback"],
  ["reasoning", "Reasoning behind decisions"],
  ["other", "Other"],
] as const;
const CAT_LABEL = Object.fromEntries(CATEGORIES) as Record<string, string>;

const SOURCE_LABEL: Record<string, string> = {
  manual: "Added by hand",
  import_chatgpt: "From ChatGPT history",
  import_claude: "From Claude history",
  import_grok: "From Grok history",
  memory_dump: "From AI memory answers",
  interview: "From chat with JohnsAI",
  conversation: "Learned in chat",
  correction: "Your correction",
  clarification: "Your answer to a question",
};

interface Item {
  id: string;
  category: string;
  title: string;
  content: string;
  quote: string | null;
  source: string;
  source_ref: string | null;
  source_date: string | null;
  confidence: "normal" | "unsure";
  rule: unknown;
  status: "draft" | "approved" | "rejected" | "retired";
  version: number;
  importance?: "normal" | "important";
  conversation_id?: string | null;
  source_at?: string | null;
  supersedes?: string | null;
  superseded_by?: string | null;
  valid_to?: string | null;
  conflict_note?: string | null;
  use_count?: number;
}

const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

const RULE_HELP = `Optional. Makes the order checker test this rule. Examples:
{"type":"range","field":"chest","min":32,"max":60,"garment":"jacket"}
{"type":"diff","a":"chest","b":"waist","minDiff":2,"garment":"jacket","severity":"escalate"}
{"type":"required","fields":["chest","waist","sleeve"],"garment":"jacket"}
{"type":"history","field":"waist","maxChange":2}`;

type Tab = "draft" | "approved" | "retired" | "rejected" | "review";
const TAB_LABEL: Record<Tab, string> = { draft: "To approve", approved: "Approved", review: "Questions & tests", retired: "Outdated", rejected: "Rejected" };

export default function KnowledgePage() {
  return (
    <Suspense>
      <KnowledgeInner />
    </Suspense>
  );
}

function KnowledgeInner() {
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get("view") === "review" ? "review" : "draft");
  const [history, setHistory] = useState<string | null>(null);
  const [cat, setCat] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (tab === "review") {
      const j = await (await fetch("/api/knowledge?status=draft")).json();
      setCounts(j.counts ?? {});
      return setLoading(false);
    }
    setLoading(true);
    const qs = new URLSearchParams({ status: tab, ...(cat ? { category: cat } : {}) });
    const r = await fetch(`/api/knowledge?${qs}`);
    const j = await r.json();
    setItems(j.items ?? []);
    setCounts(j.counts ?? {});
    setLoading(false);
  }, [tab, cat]);

  useEffect(() => {
    // Data fetch on mount/filter change; state is set after the request returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function patch(id: string, body: Record<string, unknown>) {
    setErr(null);
    const r = await fetch(`/api/knowledge/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      setErr((await r.json()).error ?? "Could not save");
      return false;
    }
    await load();
    return true;
  }

  async function approveAllShown() {
    if (!confirm(`Approve all ${items.length} items shown? Only do this after reading them.`)) return;
    for (const i of items) await patch(i.id, { status: "approved" });
  }

  return (
    <div>
      <PageHeader
        title="Knowledge"
        subtitle="Everything JohnsAI has learned about John and his business. It learns from every chat automatically; anything under Approved is used in answers. Retire or reject anything that is wrong."
      >
        <button onClick={() => setAdding(true)} className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink">
          + Add item
        </button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-8">
        <div className="flex rounded-lg border border-rule bg-card p-0.5 text-sm">
          {(["draft", "approved", "review", "retired", "rejected"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 ${tab === t ? "bg-ink text-paper" : "text-ink-2"}`}
            >
              {TAB_LABEL[t]} {t !== "review" && <span className="opacity-60">{counts[t] ?? 0}</span>}
            </button>
          ))}
        </div>
        <select
          hidden={tab === "review"}
          value={cat}
          onChange={(e) => setCat(e.target.value)}
          className="rounded-lg border border-rule bg-card px-2 py-1.5 text-sm"
        >
          <option value="">All topics</option>
          {CATEGORIES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        {tab === "draft" && items.length > 1 && (
          <button onClick={approveAllShown} className="text-sm text-ink-2 underline">
            Approve all shown
          </button>
        )}
      </div>

      {err && <p className="mx-4 mb-2 rounded bg-bad-soft p-2 text-sm text-bad md:mx-8">{err}</p>}

      {adding && (
        <div className="mx-4 mb-4 md:mx-8">
          <ItemForm
            onCancel={() => setAdding(false)}
            onSave={async (v) => {
              setErr(null);
              const r = await fetch("/api/knowledge", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ ...v, source: "manual", status: "approved" }),
              });
              if (!r.ok) {
                setErr((await r.json()).error ?? "Could not save");
                return;
              }
              setAdding(false);
              setTab("approved");
              await load();
            }}
          />
        </div>
      )}

      {tab === "review" && (
        <div className="px-4 pb-10 md:px-8">
          <MemoryReview />
        </div>
      )}

      <div className={`space-y-3 px-4 pb-10 md:px-8 ${tab === "review" ? "hidden" : ""}`}>
        {loading && <p className="text-sm text-ink-3">Loading…</p>}
        {!loading && items.length === 0 && (
          <p className="rounded-lg border border-dashed border-rule p-6 text-center text-sm text-ink-3">
            {tab === "draft" ? "Nothing waiting for approval." : tab === "retired" ? "Nothing outdated yet. When you approve a change, the old version moves here." : "No items here yet."}
          </p>
        )}
        {items.map((it) =>
          editing === it.id ? (
            <ItemForm
              key={it.id}
              initial={it}
              onCancel={() => setEditing(null)}
              onSave={async (v) => {
                if (await patch(it.id, v)) setEditing(null);
              }}
            />
          ) : (
            <article key={it.id} className="rounded-xl border border-rule bg-card p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                <span className="rounded-full bg-paper-2 px-2 py-0.5 font-medium text-ink-2">{CAT_LABEL[it.category] ?? it.category}</span>
                <span>{SOURCE_LABEL[it.source] ?? it.source}</span>
                {it.source_ref && <span>· {it.source_ref}</span>}
                {it.source_date && <span>· {it.source_date}</span>}
                {it.source_at && !it.source_date && <span>· {day(it.source_at)}</span>}
                {it.conversation_id && (
                  <a href={`/c/${it.conversation_id}`} className="underline hover:text-ink">
                    open chat
                  </a>
                )}
                {it.importance === "important" && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-accent">Important</span>}
                {it.confidence === "unsure" && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-warn">Unsure</span>}
                {it.version > 1 && <span>· v{it.version}</span>}
                {it.status === "retired" && it.valid_to && <span className="rounded-full bg-paper-2 px-2 py-0.5">Outdated since {day(it.valid_to)}</span>}
                {it.status === "approved" && (it.use_count ?? 0) > 0 && <span>· used {it.use_count}×</span>}
              </div>
              {it.conflict_note && it.status === "draft" && (
                <p className="mt-2 rounded-md bg-warn-soft px-2 py-1 text-xs text-warn">
                  {it.conflict_note}
                  {it.supersedes ? " Approving this retires the old version." : ""}
                </p>
              )}
              <h3 className="mt-2 font-medium">{it.title}</h3>
              <p className="mt-1 text-sm whitespace-pre-wrap text-ink-2">{it.content}</p>
              {it.quote && (
                <blockquote className="mt-2 border-l-2 border-accent pl-3 text-sm text-ink-2 italic">“{it.quote}”</blockquote>
              )}
              {it.rule ? (
                <pre className="mt-2 overflow-x-auto rounded bg-paper-2 p-2 text-xs text-ink-2">Order rule: {JSON.stringify(it.rule)}</pre>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                {it.status !== "approved" && (
                  <button onClick={() => patch(it.id, { status: "approved" })} className="rounded-md bg-ink px-3 py-1 text-paper">
                    Approve
                  </button>
                )}
                <button onClick={() => setEditing(it.id)} className="rounded-md border border-rule px-3 py-1 text-ink-2">
                  Edit
                </button>
                {it.status === "draft" && (
                  <button onClick={() => patch(it.id, { status: "rejected" })} className="rounded-md border border-rule px-3 py-1 text-ink-2">
                    Reject
                  </button>
                )}
                {it.status === "approved" && (
                  <button onClick={() => patch(it.id, { status: "retired" })} className="rounded-md border border-rule px-3 py-1 text-ink-2">
                    Retire
                  </button>
                )}
                <button onClick={() => setHistory(history === it.id ? null : it.id)} className="rounded-md px-2 py-1 text-ink-3 hover:text-ink">
                  {history === it.id ? "Hide history" : "History"}
                </button>
              </div>
              {history === it.id && <ItemHistory id={it.id} />}
            </article>
          ),
        )}
      </div>
    </div>
  );
}

function ItemForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: Partial<Item>;
  onSave: (v: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const [category, setCategory] = useState(initial?.category ?? "tailoring");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [content, setContent] = useState(initial?.content ?? "");
  const [quote, setQuote] = useState(initial?.quote ?? "");
  const [rule, setRule] = useState(initial?.rule ? JSON.stringify(initial.rule) : "");
  const [saving, setSaving] = useState(false);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave({ category, title, content, quote: quote || null, rule: rule.trim() || null });
        setSaving(false);
      }}
      className="space-y-3 rounded-xl border border-accent/40 bg-card p-4"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-lg border border-rule bg-paper px-2 py-2 text-sm">
          {CATEGORIES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          placeholder="Short title, e.g. Jacket chest ease"
          className="rounded-lg border border-rule bg-paper px-3 py-2 text-sm sm:col-span-2"
        />
      </div>
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        required
        rows={3}
        placeholder="The rule or fact in plain words"
        className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm"
      />
      <input
        value={quote}
        onChange={(e) => setQuote(e.target.value)}
        placeholder="John's own words (optional)"
        className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm"
      />
      <div>
        <textarea
          value={rule}
          onChange={(e) => setRule(e.target.value)}
          rows={2}
          placeholder='Order-checker rule as JSON (optional), e.g. {"type":"range","field":"chest","min":32,"max":60}'
          className="w-full rounded-lg border border-rule bg-paper px-3 py-2 font-mono text-xs"
        />
        <details className="mt-1 text-xs text-ink-3">
          <summary className="cursor-pointer">Rule formats</summary>
          <pre className="mt-1 whitespace-pre-wrap">{RULE_HELP}</pre>
        </details>
      </div>
      <div className="flex gap-2">
        <button disabled={saving} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-50">
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-md border border-rule px-3 py-1.5 text-sm text-ink-2">
          Cancel
        </button>
      </div>
    </form>
  );
}

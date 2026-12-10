"use client";

import { useEffect, useState } from "react";

interface Action {
  id: string;
  type: string;
  label: string;
  summary: string;
  payload: Record<string, unknown>;
  status: "pending" | "running" | "done" | "failed" | "cancelled";
  result: unknown;
  error: string | null;
}

const STATUS: Record<Action["status"], { text: string; cls: string }> = {
  pending: { text: "Waiting for your approval", cls: "bg-warn-soft text-warn" },
  running: { text: "Running…", cls: "bg-paper-2 text-ink-2" },
  done: { text: "Done", cls: "bg-ok-soft text-ok" },
  failed: { text: "Failed", cls: "bg-bad-soft text-bad" },
  cancelled: { text: "Cancelled", cls: "bg-paper-2 text-ink-3" },
};

const field = "w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 text-sm text-ink focus:border-accent focus:outline-none";

function Row({ k, v }: { k: string; v: unknown }) {
  if (v === undefined || v === null || v === "") return null;
  const text = typeof v === "string" ? v : Array.isArray(v) ? v.join(", ") : JSON.stringify(v);
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 text-sm">
      <span className="text-ink-3">{k}</span>
      <span className="break-words whitespace-pre-wrap text-ink">{text}</span>
    </div>
  );
}

function when(iso?: unknown) {
  if (typeof iso !== "string") return iso;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function Details({ a }: { a: Action }) {
  const p = a.payload;
  switch (a.type) {
    case "calendar_create":
      return (
        <>
          <Row k="Title" v={p.title} />
          <Row k="Starts" v={when(p.start)} />
          <Row k="Ends" v={when(p.end)} />
          <Row k="Where" v={p.location} />
          <Row k="Invites" v={p.attendees} />
          <Row k="Notes" v={p.description} />
        </>
      );
    case "calendar_update": {
      const c = (p.changes ?? {}) as Record<string, unknown>;
      return (
        <>
          <Row k="Event" v={a.summary.replace(/^Change /, "")} />
          <Row k="New title" v={c.title} />
          <Row k="New start" v={when(c.start)} />
          <Row k="New end" v={when(c.end)} />
          <Row k="Where" v={c.location} />
          <Row k="Invites" v={c.attendees} />
        </>
      );
    }
    case "calendar_delete":
      return <Row k="Event" v={p.title ?? p.event_id} />;
    case "airtable_create":
    case "airtable_update": {
      const fields = (p.fields ?? {}) as Record<string, unknown>;
      const before = (p.before ?? {}) as Record<string, unknown>;
      return (
        <>
          <Row k="Table" v={p.table} />
          {Object.entries(fields).map(([k, v]) => (
            <Row key={k} k={k} v={a.type === "airtable_update" && k in before ? `${JSON.stringify(before[k])} → ${JSON.stringify(v)}` : v} />
          ))}
        </>
      );
    }
    case "workflow_run":
      return (
        <>
          <Row k="Workflow" v={p.workflow} />
          {Object.entries((p.input ?? {}) as Record<string, unknown>).map(([k, v]) => (
            <Row key={k} k={k} v={v} />
          ))}
        </>
      );
    default:
      return <pre className="overflow-x-auto text-xs">{JSON.stringify(p, null, 2)}</pre>;
  }
}

/** Shown in the chat for anything the assistant proposes. Nothing runs until Approve. */
export function ActionCard({ id }: { id: string }) {
  const [a, setA] = useState<Action | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState<{ to: string; cc: string; subject: string; body: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/actions/${id}`)
      .then((r) => r.json())
      .then((j) => {
        if (!live) return;
        if (j.error) return setErr(j.error);
        setA(j.action);
        if (j.action.type === "gmail_send") {
          const p = j.action.payload;
          setEmail({ to: p.to ?? "", cc: p.cc ?? "", subject: p.subject ?? "", body: p.body ?? "" });
        }
      })
      .catch(() => live && setErr("Could not load this action"));
    return () => {
      live = false;
    };
  }, [id]);

  async function decide(decision: "approve" | "cancel") {
    setBusy(true);
    setErr(null);
    const r = await fetch(`/api/actions/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision, edits: decision === "approve" && email ? email : undefined }),
    });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(j.error ?? "Failed");
    setA(j.action);
  }

  if (err && !a) return <div className="my-2 rounded-lg bg-bad-soft p-3 text-sm text-bad">{err}</div>;
  if (!a) return <div className="my-2 h-24 animate-pulse rounded-xl border border-rule bg-card" />;

  const pending = a.status === "pending";
  const s = STATUS[a.status];
  return (
    <div className={`my-3 rounded-xl border bg-card p-4 ${pending ? "border-accent/50 shadow-sm" : "border-rule"}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{a.label}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}>{s.text}</span>
      </div>

      {a.type === "gmail_send" && email ? (
        pending ? (
          <div className="space-y-2">
            <input className={field} value={email.to} onChange={(e) => setEmail({ ...email, to: e.target.value })} aria-label="To" placeholder="To" />
            <input className={field} value={email.cc} onChange={(e) => setEmail({ ...email, cc: e.target.value })} aria-label="Cc" placeholder="Cc" />
            <input className={field} value={email.subject} onChange={(e) => setEmail({ ...email, subject: e.target.value })} aria-label="Subject" placeholder="Subject" />
            <textarea className={`${field} min-h-40`} value={email.body} onChange={(e) => setEmail({ ...email, body: e.target.value })} aria-label="Message" />
            {a.payload.reply_to_thread_id ? <p className="text-xs text-ink-3">Sent as a reply in the same thread.</p> : null}
          </div>
        ) : (
          <div className="space-y-1">
            <Row k="To" v={email.to} />
            <Row k="Cc" v={email.cc} />
            <Row k="Subject" v={email.subject} />
            <Row k="Message" v={email.body.length > 300 ? `${email.body.slice(0, 300)}…` : email.body} />
          </div>
        )
      ) : (
        <div className="space-y-1">
          <Details a={a} />
        </div>
      )}

      {a.status === "failed" && a.error && <p className="mt-3 rounded bg-bad-soft p-2 text-sm text-bad">{a.error}</p>}
      {err && <p className="mt-3 rounded bg-bad-soft p-2 text-sm text-bad">{err}</p>}

      {pending && (
        <div className="mt-4 flex gap-2">
          <button
            onClick={() => decide("approve")}
            disabled={busy}
            className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-50"
          >
            {busy ? "Working…" : a.type === "gmail_send" ? "Send" : "Approve"}
          </button>
          <button onClick={() => decide("cancel")} disabled={busy} className="rounded-md border border-rule px-4 py-1.5 text-sm text-ink-2">
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

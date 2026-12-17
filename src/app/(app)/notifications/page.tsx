"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/Shell";
import { Markdown } from "@/components/Markdown";
import { PushToggle } from "@/components/PushToggle";

interface Note {
  id: string;
  kind: "email" | "digest" | "info" | "alert";
  title: string;
  summary: string;
  category: string | null;
  priority: "low" | "normal" | "urgent";
  data: { thread_id?: string; from?: string; subject?: string; needs_reply?: boolean; suggested_action?: string; url?: string };
  read_at: string | null;
  conversation_id: string | null;
  created_at: string;
}

function ago(iso: string) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const KIND_LABEL: Record<Note["kind"], string> = { email: "Email", digest: "Digest", info: "Update", alert: "Alert" };

export default function NotificationsPage() {
  const router = useRouter();
  const [notes, setNotes] = useState<Note[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/notifications${unreadOnly ? "?unread=1" : ""}`);
    const j = await r.json();
    setLoading(false);
    if (!r.ok) return setErr(j.error ?? "Could not load");
    setNotes(j.notifications);
    window.dispatchEvent(new Event("johnsai:notifications-changed"));
  }, [unreadOnly]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  async function markRead(n: Note, read = true) {
    await fetch(`/api/notifications/${n.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ read }) });
    load();
  }

  async function readAll() {
    await fetch("/api/notifications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "read_all" }) });
    load();
  }

  async function remove(n: Note) {
    await fetch(`/api/notifications/${n.id}`, { method: "DELETE" });
    load();
  }

  async function openInChat(n: Note) {
    setOpening(n.id);
    setErr(null);
    const r = await fetch(`/api/notifications/${n.id}/chat`, { method: "POST" });
    const j = await r.json();
    setOpening(null);
    if (!r.ok) return setErr(j.error ?? "Could not open");
    window.dispatchEvent(new Event("johnsai:chats-changed"));
    router.push(`/c/${j.conversationId}`);
  }

  return (
    <div>
      <PageHeader title="Notifications" subtitle="New emails, digests and updates from your automations. Open any item in chat to reply or give instructions.">
        <PushToggle />
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
          Unread only
        </label>
        <button onClick={readAll} className="rounded-lg border border-rule px-3 py-1.5 text-sm text-ink-2 hover:text-ink">
          Mark all read
        </button>
      </PageHeader>

      <div className="mx-auto max-w-3xl space-y-3 px-4 py-5 md:px-8">
        {err && <p className="rounded-lg bg-bad-soft p-3 text-sm text-bad">{err}</p>}
        {loading && <p className="text-sm text-ink-3">Loading…</p>}
        {!loading && notes.length === 0 && (
          <p className="rounded-lg border border-dashed border-rule p-6 text-center text-sm text-ink-3">
            Nothing here yet. Notifications arrive from n8n (new emails, digests) once the workflows are running.
          </p>
        )}

        {notes.map((n) => {
          const unread = !n.read_at;
          return (
            <article
              key={n.id}
              className={`rounded-xl border bg-card p-4 ${unread ? "border-accent/40 shadow-sm" : "border-rule opacity-80"}`}
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                {unread && <span className="h-2 w-2 rounded-full bg-accent" aria-label="Unread" />}
                <span className="font-medium text-ink-2">{KIND_LABEL[n.kind]}</span>
                {n.category && n.category !== KIND_LABEL[n.kind] && <span className="rounded-full bg-paper-2 px-2 py-0.5 text-ink-2">{n.category}</span>}
                {n.priority === "urgent" && <span className="rounded-full bg-bad-soft px-2 py-0.5 font-medium text-bad">Urgent</span>}
                {n.data?.needs_reply && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-warn">Needs reply</span>}
                <span className="ml-auto">{ago(n.created_at)}</span>
              </div>
              <h3 className="mt-2 font-medium">{n.title}</h3>
              {n.kind === "email" && n.data?.from && <p className="text-xs text-ink-3">From {n.data.from}</p>}
              {n.summary && (
                <div className="mt-1 text-sm text-ink-2">
                  {n.kind === "digest" ? <Markdown text={n.summary} /> : <p className="whitespace-pre-wrap">{n.summary}</p>}
                </div>
              )}
              {n.data?.suggested_action && <p className="mt-2 text-sm text-ink">Suggested: {n.data.suggested_action}</p>}

              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                {n.data?.url?.startsWith("/") && (
                  <a href={n.data.url} className="rounded-md bg-ink px-3 py-1 font-medium text-paper">
                    Open
                  </a>
                )}
                <button
                  onClick={() => openInChat(n)}
                  disabled={opening === n.id}
                  className="rounded-md bg-accent px-3 py-1 font-medium text-accent-ink disabled:opacity-50"
                >
                  {opening === n.id ? "Opening…" : n.conversation_id ? "Continue in chat" : n.kind === "email" ? "Reply / instruct" : "Discuss in chat"}
                </button>
                {n.data?.thread_id && (
                  <a
                    href={`https://mail.google.com/mail/u/0/#all/${n.data.thread_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md border border-rule px-3 py-1 text-ink-2 hover:text-ink"
                  >
                    Open in Gmail
                  </a>
                )}
                <button onClick={() => markRead(n, unread)} className="rounded-md border border-rule px-3 py-1 text-ink-2 hover:text-ink">
                  {unread ? "Mark read" : "Mark unread"}
                </button>
                <button onClick={() => remove(n)} className="px-2 py-1 text-ink-3 hover:text-bad" aria-label="Delete notification">
                  Delete
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

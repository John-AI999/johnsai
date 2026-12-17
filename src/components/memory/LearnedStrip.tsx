"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface Learned {
  id: string;
  category: string;
  title: string;
  content: string;
  status: string;
  importance: string;
  conflict_note: string | null;
  replaces: { id: string; title: string; content: string } | null;
  created_at: string;
}

/**
 * Under the chat: what JohnsAI just learned from this conversation (saved
 * automatically, with Undo), or drafts to approve if auto-learning is off.
 * It checks for a short while after each reply (learning runs in the background).
 */
export function LearnedStrip({ conversationId, tick }: { conversationId: string; tick: number }) {
  const [items, setItems] = useState<Learned[]>([]);
  const [done, setDone] = useState<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/memory/learned?conversation=${conversationId}`).catch(() => null);
    if (!r?.ok) return [];
    const j = await r.json();
    // Drafts always; saved items only while they're fresh (so old chats stay clean).
    const recent = Date.now() - 30 * 60 * 1000;
    const list = ((j.items ?? []) as Learned[]).filter((i) => i.status === "draft" || Date.parse(i.created_at) > recent);
    setItems(list);
    return list;
  }, [conversationId]);

  useEffect(() => {
    let tries = 0;
    const poll = async () => {
      await load();
      // Learning runs after the reply; keep checking for about 30 seconds.
      if (++tries < 10) timer.current = setTimeout(poll, 3000);
    };
    poll();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load, tick]);

  async function decide(id: string, status: "approved" | "rejected") {
    setDone((d) => ({ ...d, [id]: "…" }));
    const r = await fetch(`/api/knowledge/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
    setDone((d) => ({ ...d, [id]: r.ok ? status : "error" }));
    load();
  }

  const drafts = items.filter((i) => i.status === "draft" || i.status === "approved" || done[i.id]);
  if (!drafts.length) return null;
  const anyDraft = drafts.some((d) => d.status === "draft");
  return (
    <div className="mb-6 rounded-xl border border-accent/30 bg-accent-soft/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{anyDraft ? "Learned from this chat — use it from now on?" : "Learned from this chat"}</p>
        {drafts.filter((d) => d.status === "draft").length > 1 && (
          <button
            onClick={() => drafts.filter((d) => d.status === "draft").forEach((d) => decide(d.id, "approved"))}
            className="text-xs text-ink-2 underline"
          >
            Approve all
          </button>
        )}
      </div>
      <ul className="mt-2 space-y-2">
        {drafts.map((d) => (
          <li key={d.id} className="rounded-lg bg-card p-2.5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <span className="font-medium">{d.title}</span>
                {d.importance === "important" && <span className="ml-2 rounded-full bg-accent-soft px-1.5 text-[11px] text-accent">Important</span>}
                <p className="text-ink-2">{d.content}</p>
                {d.replaces && (
                  <p className="mt-1 text-xs text-warn">
                    {d.status === "draft" ? "Replaces" : "Replaced"}: {d.replaces.title} — {d.replaces.content}
                  </p>
                )}
              </div>
              {d.status === "rejected" || done[d.id] === "rejected" ? (
                <span className="text-xs text-ink-3">Removed{d.replaces ? " — old version restored" : ""}</span>
              ) : d.status === "approved" || done[d.id] === "approved" ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-ok">Saved</span>
                  <button onClick={() => decide(d.id, "rejected")} disabled={done[d.id] === "…"} className="text-xs text-ink-3 underline hover:text-ink">
                    Undo
                  </button>
                </div>
              ) : (
                <div className="flex gap-1.5">
                  <button onClick={() => decide(d.id, "approved")} disabled={done[d.id] === "…"} className="rounded-md bg-ink px-2.5 py-1 text-xs text-paper">
                    Approve
                  </button>
                  <button onClick={() => decide(d.id, "rejected")} disabled={done[d.id] === "…"} className="rounded-md border border-rule px-2.5 py-1 text-xs text-ink-2">
                    Reject
                  </button>
                  <a href={`/knowledge`} className="rounded-md px-1.5 py-1 text-xs text-ink-3 hover:text-ink">
                    Edit
                  </a>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

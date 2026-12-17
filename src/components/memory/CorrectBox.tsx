"use client";

import { useState } from "react";

/** "Correct" under a reply: John says what was wrong; it becomes a correction to approve. */
export function CorrectBox({ conversationId, messageId, onSaved, onClose }: { conversationId: string; messageId: string; onSaved: () => void; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        const r = await fetch("/api/memory/correct", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversationId, messageId, note }),
        });
        setBusy(false);
        if (!r.ok) return setErr((await r.json().catch(() => ({}))).error ?? "Could not save");
        onSaved();
        onClose();
      }}
      className="mt-2 space-y-2 rounded-lg border border-rule bg-card p-3"
    >
      <textarea
        autoFocus
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="What's wrong, and what's right? e.g. Minimum chest ease is 3.5 inches now, not 4."
        className="w-full rounded-md border border-rule bg-paper px-2 py-1.5 text-sm"
      />
      {err && <p className="text-xs text-bad">{err}</p>}
      <div className="flex gap-2 text-sm">
        <button disabled={busy || note.trim().length < 3} className="rounded-md bg-ink px-3 py-1 text-paper disabled:opacity-40">
          {busy ? "Saving…" : "Save correction"}
        </button>
        <button type="button" onClick={onClose} className="rounded-md border border-rule px-3 py-1 text-ink-2">
          Cancel
        </button>
      </div>
    </form>
  );
}

"use client";

import { useEffect, useState } from "react";

interface Data {
  item: { version: number; source_at: string | null; approved_at: string | null; use_count: number; last_used_at: string | null; valid_to: string | null };
  versions: { version: number; title: string; content: string; status: string; changed_at: string }[];
  links: { id: string; title: string; content: string; status: string; approved_at: string | null; valid_to: string | null }[];
}
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

/** Earlier versions of one memory item and what it replaced / was replaced by. */
export function ItemHistory({ id }: { id: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/knowledge/${id}/versions`)
      .then(async (r) => (r.ok ? setD(await r.json()) : setErr((await r.json()).error ?? "Could not load")))
      .catch(() => setErr("Could not load"));
  }, [id]);
  if (err) return <p className="mt-3 text-xs text-bad">{err}</p>;
  if (!d) return <p className="mt-3 text-xs text-ink-3">Loading…</p>;
  return (
    <div className="mt-3 space-y-2 border-t border-rule pt-3 text-xs text-ink-2">
      <p>
        Learned {day(d.item.source_at)} · approved {day(d.item.approved_at)} · used in {d.item.use_count} answer{d.item.use_count === 1 ? "" : "s"}
        {d.item.last_used_at ? `, last ${day(d.item.last_used_at)}` : ""}
      </p>
      {d.links.map((l) => (
        <p key={l.id} className="rounded bg-paper-2 p-2">
          <span className="font-medium">{l.status === "retired" ? "Replaced:" : "Replaced by:"}</span> {l.title} — {l.content}
          {l.valid_to ? ` (outdated since ${day(l.valid_to)})` : ""}
        </p>
      ))}
      {d.versions.length > 0 ? (
        <ul className="space-y-1">
          {d.versions.map((v, i) => (
            <li key={i}>
              <span className="text-ink-3">
                v{v.version} · {v.status} · until {day(v.changed_at)}:
              </span>{" "}
              {v.title} — {v.content}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-3">No earlier versions.</p>
      )}
    </div>
  );
}

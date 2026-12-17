"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/Shell";
import { VoiceSettingsCard } from "@/components/voice/VoiceSettingsCard";
import { MemorySettingsCard } from "@/components/memory/MemorySettingsCard";

interface Workflow {
  id: string;
  name: string;
  description: string;
  webhook_url: string;
  needs_approval: boolean;
  active: boolean;
}
interface Status {
  google: { configured: boolean; connected: boolean; account: string | null; since: string | null; redirectUri: string | null };
  airtable: { configured: boolean; bases?: { id: string; name: string }[]; error?: string };
  workflows: Workflow[];
  api: { keySet: boolean; url: string };
  timezone: string;
  missingMigrations: string[];
}

const input = "w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none";
const card = "rounded-xl border border-rule bg-card p-5";

function Badge({ on, onText, offText }: { on: boolean; onText: string; offText: string }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${on ? "bg-ok-soft text-ok" : "bg-paper-2 text-ink-3"}`}>
      {on ? onText : offText}
    </span>
  );
}

function SettingsInner() {
  const params = useSearchParams();
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [wf, setWf] = useState({ name: "", description: "", webhook_url: "", needs_approval: true });

  const load = useCallback(async () => {
    const r = await fetch("/api/settings");
    const j = await r.json();
    if (!r.ok) return setErr(j.error ?? "Could not load settings");
    setS(j);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const g = params.get("google");
  const banner =
    g === "connected"
      ? { cls: "bg-ok-soft text-ok", text: "Gmail and Calendar are connected." }
      : g === "denied"
        ? { cls: "bg-warn-soft text-warn", text: "Google access was not granted." }
        : g
          ? { cls: "bg-bad-soft text-bad", text: `Google connection failed. ${params.get("message") ?? ""}` }
          : null;

  async function disconnect() {
    if (!confirm("Disconnect Gmail and Calendar?")) return;
    await fetch("/api/connections/google", { method: "DELETE" });
    load();
  }

  async function addWorkflow(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const r = await fetch("/api/workflows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(wf) });
    if (!r.ok) return setErr((await r.json()).error ?? "Could not add");
    setWf({ name: "", description: "", webhook_url: "", needs_approval: true });
    load();
  }

  async function patchWorkflow(id: string, body: Partial<Workflow>) {
    await fetch(`/api/workflows/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    load();
  }

  async function removeWorkflow(id: string) {
    if (!confirm("Remove this workflow from JohnsAI? (It stays in n8n.)")) return;
    await fetch(`/api/workflows/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div>
      <PageHeader title="Settings" subtitle="Connected accounts and automations. Anything that sends or changes something always asks for approval in the chat." />
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-8">
        {banner && <p className={`rounded-lg p-3 text-sm ${banner.cls}`}>{banner.text}</p>}
        {err && <p className="rounded-lg bg-bad-soft p-3 text-sm text-bad">{err}</p>}
        {!s && !err && <p className="text-sm text-ink-3">Loading…</p>}

        {s && s.missingMigrations.length > 0 && (
          <div className="rounded-lg border border-bad/40 bg-bad-soft p-3 text-sm text-bad">
            <p className="font-medium">The database needs updating.</p>
            <p className="mt-1">
              In Supabase → SQL Editor, run these files from <code>supabase/migrations</code>: {s.missingMigrations.join(", ")}. Until then some features
              (like saving chats) won&apos;t work properly.
            </p>
          </div>
        )}
        {s && (
          <>
            <VoiceSettingsCard />
            <MemorySettingsCard />

            <section className={card}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-lg font-semibold">Gmail and Google Calendar</h2>
                <Badge on={s.google.connected} onText="Connected" offText="Not connected" />
              </div>
              <p className="mt-1 text-sm text-ink-2">
                Read and search mail, save drafts, send with approval. See the calendar, find free time, book or change events with approval.
              </p>
              {s.google.connected ? (
                <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                  <span>{s.google.account}</span>
                  <button onClick={disconnect} className="rounded-md border border-rule px-3 py-1.5 text-ink-2 hover:text-bad">
                    Disconnect
                  </button>
                </div>
              ) : s.google.configured ? (
                <a href="/api/oauth/google/start" className="mt-4 inline-block rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-ink">
                  Connect Google
                </a>
              ) : (
                <p className="mt-4 rounded-lg bg-warn-soft p-3 text-sm text-warn">
                  Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and ENCRYPTION_KEY to .env.local, then restart.
                  {s.google.redirectUri && (
                    <>
                      {" "}Redirect URI to register in Google Cloud: <code className="break-all">{s.google.redirectUri}</code>
                    </>
                  )}
                </p>
              )}
              <p className="mt-3 text-xs text-ink-3">Time zone for calendar: {s.timezone} (APP_TIMEZONE)</p>
            </section>

            <section className={card}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-lg font-semibold">Airtable</h2>
                <Badge on={s.airtable.configured && !s.airtable.error} onText="Connected" offText={s.airtable.error ? "Error" : "Not set up"} />
              </div>
              <p className="mt-1 text-sm text-ink-2">Read any table; add or change records with approval.</p>
              {s.airtable.error && <p className="mt-3 rounded bg-bad-soft p-2 text-sm text-bad">{s.airtable.error}</p>}
              {s.airtable.bases?.length ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {s.airtable.bases.map((b) => (
                    <li key={b.id}>
                      {b.name} <span className="text-xs text-ink-3">{b.id}</span>
                    </li>
                  ))}
                </ul>
              ) : !s.airtable.configured ? (
                <p className="mt-3 text-sm text-ink-3">Add AIRTABLE_TOKEN (a personal access token) to .env.local and restart.</p>
              ) : null}
            </section>

            <section className={card}>
              <h2 className="font-serif text-lg font-semibold">n8n workflows</h2>
              <p className="mt-1 text-sm text-ink-2">
                Workflows JohnsAI can start. In n8n, begin the workflow with a Webhook node (POST) and paste its production URL here.
              </p>

              <ul className="mt-4 space-y-2">
                {s.workflows.map((w) => (
                  <li key={w.id} className="rounded-lg border border-rule p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{w.name}</span>
                      <div className="flex gap-3 text-xs">
                        <label className="flex items-center gap-1 text-ink-2">
                          <input type="checkbox" checked={w.needs_approval} onChange={(e) => patchWorkflow(w.id, { needs_approval: e.target.checked })} />
                          Ask before running
                        </label>
                        <label className="flex items-center gap-1 text-ink-2">
                          <input type="checkbox" checked={w.active} onChange={(e) => patchWorkflow(w.id, { active: e.target.checked })} />
                          Active
                        </label>
                        <button onClick={() => removeWorkflow(w.id)} className="text-ink-3 hover:text-bad">
                          Remove
                        </button>
                      </div>
                    </div>
                    {w.description && <p className="mt-1 text-sm text-ink-2">{w.description}</p>}
                    <p className="mt-1 truncate text-xs text-ink-3">{w.webhook_url}</p>
                  </li>
                ))}
                {s.workflows.length === 0 && <li className="text-sm text-ink-3">No workflows yet.</li>}
              </ul>

              <form onSubmit={addWorkflow} className="mt-4 space-y-2 border-t border-rule pt-4">
                <input className={input} required placeholder="Name, e.g. Send order to factory" value={wf.name} onChange={(e) => setWf({ ...wf, name: e.target.value })} />
                <input
                  className={input}
                  placeholder="What it does and what input it needs, e.g. Needs order_no"
                  value={wf.description}
                  onChange={(e) => setWf({ ...wf, description: e.target.value })}
                />
                <input className={input} required type="url" placeholder="Webhook URL from n8n" value={wf.webhook_url} onChange={(e) => setWf({ ...wf, webhook_url: e.target.value })} />
                <label className="flex items-center gap-2 text-sm text-ink-2">
                  <input type="checkbox" checked={wf.needs_approval} onChange={(e) => setWf({ ...wf, needs_approval: e.target.checked })} />
                  Ask John before running
                </label>
                <button className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-accent-ink">Add workflow</button>
              </form>

              <div className="mt-5 rounded-lg bg-paper-2 p-3 text-xs text-ink-2">
                <p className="font-medium text-ink">From n8n to JohnsAI</p>
                <p className="mt-1">
                  HTTP Request node: POST <code className="break-all">{s.api.url}</code>, header <code>Authorization: Bearer &lt;JOHNSAI_API_KEY&gt;</code>, body{" "}
                  <code>{'{ "question": "…" }'}</code>.
                </p>
                {!s.api.keySet && <p className="mt-1 text-warn">JOHNSAI_API_KEY is not set yet.</p>}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense>
      <SettingsInner />
    </Suspense>
  );
}

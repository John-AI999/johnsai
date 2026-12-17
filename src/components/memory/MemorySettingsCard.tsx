"use client";

import { useEffect, useState } from "react";

/** Settings → Memory. */
export function MemorySettingsCard() {
  const [auto, setAuto] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/memory/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setAuto(j.autoApprove))
      .catch(() => {});
  }, []);
  async function save(v: boolean) {
    setAuto(v);
    const r = await fetch("/api/memory/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ autoApprove: v }) });
    setMsg(r.ok ? "Saved" : ((await r.json().catch(() => ({}))).error ?? "Could not save"));
  }
  return (
    <section className="rounded-xl border border-rule bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-serif text-lg font-semibold">Memory</h2>
        {msg && <span className={`text-xs ${msg === "Saved" ? "text-ok" : "text-bad"}`}>{msg}</span>}
      </div>
      <p className="mt-1 text-sm text-ink-2">
        JohnsAI learns from every chat: rules, preferences, decisions and corrections. A newer statement replaces the older one, which stays under Knowledge → Outdated.
      </p>
      <label className="mt-4 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5" checked={auto} onChange={(e) => save(e.target.checked)} />
        <span>
          <span className="font-medium">Use what it learns straight away</span>
          <span className="block text-ink-3">Off: everything learned waits for your approval first.</span>
        </span>
      </label>
    </section>
  );
}

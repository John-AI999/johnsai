"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/Shell";

interface F {
  id: string;
  name: string;
  mime: string;
  size_bytes: number;
  status: string;
  error: string | null;
  created_at: string;
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function FilesPage() {
  const [files, setFiles] = useState<F[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/files");
    if (r.ok) setFiles((await r.json()).files);
  }, []);
  useEffect(() => {
    // Data fetch on mount/filter change; state is set after the request returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    const fd = new FormData();
    Array.from(list).slice(0, 10).forEach((f) => fd.append("files", f));
    await fetch("/api/files", { method: "POST", body: fd });
    setBusy(false);
    if (input.current) input.current.value = "";
    load();
  }

  async function open(id: string) {
    const r = await fetch(`/api/files/${id}`);
    const j = await r.json();
    if (j.url) window.open(j.url, "_blank", "noopener");
  }

  async function remove(id: string) {
    if (!confirm("Delete this file and its search index?")) return;
    await fetch(`/api/files/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <div>
      <PageHeader title="Files" subtitle="PDF, Word, Excel, CSV and images. Every file is searchable in chat.">
        <input ref={input} type="file" hidden multiple accept=".pdf,.docx,.xls,.xlsx,.csv,.txt,.md,.png,.jpg,.jpeg,.webp,image/*" onChange={(e) => upload(e.target.files)} />
        <button
          onClick={() => input.current?.click()}
          disabled={busy}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-50"
        >
          {busy ? "Reading files…" : "Upload"}
        </button>
      </PageHeader>
      <div className="px-4 py-4 md:px-8">
        {files.length === 0 ? (
          <p className="rounded-lg border border-dashed border-rule p-6 text-center text-sm text-ink-3">No files yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-rule bg-card">
            <table className="w-full text-sm">
              <thead className="bg-paper-2 text-left text-xs text-ink-3">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Size</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Added</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {files.map((f) => (
                  <tr key={f.id} className="border-t border-rule">
                    <td className="px-3 py-2">
                      <button onClick={() => open(f.id)} className="text-left hover:text-accent hover:underline">
                        {f.name}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-ink-2">{kb(f.size_bytes)}</td>
                    <td className="px-3 py-2">
                      <span
                        title={f.error ?? undefined}
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          f.status === "ready" ? "bg-ok-soft text-ok" : f.status === "failed" ? "bg-bad-soft text-bad" : "bg-warn-soft text-warn"
                        }`}
                      >
                        {f.status}
                      </span>
                      {f.status === "failed" && f.error && <p className="mt-1 max-w-md text-xs text-bad">{f.error}</p>}
                    </td>
                    <td className="px-3 py-2 text-ink-2">{new Date(f.created_at).toLocaleDateString("en-IN")}</td>
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => remove(f.id)} className="text-xs text-ink-3 hover:text-bad">
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

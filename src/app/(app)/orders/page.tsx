"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/Shell";

interface Flag {
  ruleTitle: string;
  severity: "flag" | "escalate";
  field: string;
  message: string;
}
interface Check {
  result: "pass" | "flag" | "escalate";
  flags: Flag[];
  explanation: string | null;
  run_at?: string;
}
interface Order {
  orderRef: string;
  customerRef: string;
  garment: string;
  orderDate: string | null;
  measurements: Record<string, number | null>;
  lastCheck: Check | null;
}

const BADGE: Record<Check["result"], string> = {
  pass: "bg-ok-soft text-ok",
  flag: "bg-warn-soft text-warn",
  escalate: "bg-bad-soft text-bad",
};
const LABEL: Record<Check["result"], string> = { pass: "Pass", flag: "Flag", escalate: "Ask John" };

export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [rules, setRules] = useState<{ id: string; title: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/orders?limit=30");
    const j = await r.json();
    if (!r.ok) {
      setError(j.error ?? "Could not load orders");
      return;
    }
    setError(null);
    setOrders(j.orders);
    setRules(j.rules);
  }, []);
  useEffect(() => {
    // Data fetch on mount/filter change; state is set after the request returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function run(body: Record<string, unknown>, key: string) {
    setRunning(key);
    const r = await fetch("/api/orders/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) setError((await r.json()).error ?? "Check failed");
    setRunning(null);
    load();
  }

  const checked = orders.filter((o) => o.lastCheck);
  const tally = (k: Check["result"]) => checked.filter((o) => o.lastCheck!.result === k).length;

  return (
    <div>
      <PageHeader
        title="Order checker"
        subtitle="Preview mode: reads orders only, changes nothing, sends nothing to the factory. Uses John's approved order rules."
      >
        <button
          onClick={() => run({ limit: 30 }, "all")}
          disabled={!!running || rules.length === 0}
          className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-50"
        >
          {running === "all" ? "Checking…" : "Check recent orders"}
        </button>
      </PageHeader>

      <div className="px-4 py-4 md:px-8">
        {error && <p className="mb-4 rounded bg-bad-soft p-3 text-sm text-bad">{error}</p>}
        {rules.length === 0 && !error && (
          <p className="mb-4 rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm text-warn">
            No approved order rules yet. Add rules on the Knowledge page (topic “Order rules”) and approve them.
          </p>
        )}

        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Rules active", rules.length],
            ["Pass", tally("pass")],
            ["Flagged", tally("flag")],
            ["Ask John", tally("escalate")],
          ].map(([l, n]) => (
            <div key={l} className="rounded-xl border border-rule bg-card p-3">
              <div className="text-xs text-ink-3">{l}</div>
              <div className="font-serif text-2xl font-semibold">{n}</div>
            </div>
          ))}
        </div>

        <div className="overflow-x-auto rounded-xl border border-rule bg-card">
          <table className="w-full text-sm">
            <thead className="bg-paper-2 text-left text-xs text-ink-3">
              <tr>
                <th className="px-3 py-2 font-medium">Order</th>
                <th className="px-3 py-2 font-medium">Garment</th>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Result</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <Fragment key={o.orderRef}>
                  <tr className="cursor-pointer border-t border-rule hover:bg-paper-2/50" onClick={() => setOpen(open === o.orderRef ? null : o.orderRef)}>
                    <td className="px-3 py-2 font-medium">{o.orderRef}</td>
                    <td className="px-3 py-2 text-ink-2">{o.garment || "—"}</td>
                    <td className="px-3 py-2 text-ink-2">{o.orderDate ?? "—"}</td>
                    <td className="px-3 py-2">
                      {o.lastCheck ? (
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[o.lastCheck.result]}`}>
                          {LABEL[o.lastCheck.result]}
                          {o.lastCheck.flags.length ? ` · ${o.lastCheck.flags.length}` : ""}
                        </span>
                      ) : (
                        <span className="text-xs text-ink-3">Not checked</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          run({ orderRef: o.orderRef }, o.orderRef);
                        }}
                        disabled={!!running || rules.length === 0}
                        className="text-xs text-accent underline disabled:opacity-40"
                      >
                        {running === o.orderRef ? "Checking…" : "Check"}
                      </button>
                    </td>
                  </tr>
                  {open === o.orderRef && (
                    <tr className="border-t border-rule bg-paper">
                      <td colSpan={5} className="px-3 py-3">
                        {o.lastCheck?.explanation && <p className="mb-2 text-sm text-ink">{o.lastCheck.explanation}</p>}
                        {o.lastCheck?.flags.length ? (
                          <ul className="mb-3 space-y-1">
                            {o.lastCheck.flags.map((f, i) => (
                              <li key={i} className="text-sm">
                                <span className={`mr-2 rounded px-1.5 py-0.5 text-xs ${f.severity === "escalate" ? "bg-bad-soft text-bad" : "bg-warn-soft text-warn"}`}>
                                  {f.severity === "escalate" ? "Ask John" : "Flag"}
                                </span>
                                {f.message} <span className="text-ink-3">— {f.ruleTitle}</span>
                              </li>
                            ))}
                          </ul>
                        ) : o.lastCheck ? (
                          <p className="mb-3 text-sm text-ok">No rule was broken.</p>
                        ) : null}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
                          {Object.entries(o.measurements).map(([k, v]) => (
                            <span key={k}>
                              {k}: <span className="text-ink">{v ?? "—"}</span>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {orders.length === 0 && !error && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-ink-3">
                    No orders found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

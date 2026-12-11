"use client";

import { useEffect, useState } from "react";

function keyBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

type State = "loading" | "unsupported" | "not-configured" | "off" | "on" | "blocked";

/** Turns phone/browser notifications on or off for this device. */
export function PushToggle() {
  const [state, setState] = useState<State>("loading");
  const [key, setKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.isSecureContext) return setState("unsupported");
      const r = await fetch("/api/push");
      const j = await r.json();
      if (!j.configured) return setState("not-configured");
      setKey(j.publicKey);
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function turnOn() {
    setMsg(null);
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return setState(perm === "denied" ? "blocked" : "off");
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key!) });
    await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "subscribe", subscription: sub.toJSON() }) });
    setState("on");
    const t = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test" }) }).then((r) => r.json());
    setMsg(t.sent ? "A test notification was sent to this device." : "Turned on, but the test didn't arrive. Check the VAPID keys.");
  }

  async function turnOff() {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "unsubscribe", subscription: sub.toJSON() }) });
      await sub.unsubscribe();
    }
    setState("off");
  }

  const hint: Partial<Record<State, string>> = {
    unsupported: "This browser can't receive notifications here. On iPhone, add JohnsAI to the Home Screen first (Share → Add to Home Screen) and open it from there.",
    "not-configured": "Push isn't set up on the server yet (VAPID keys in .env.local).",
    blocked: "Notifications are blocked for this site. Allow them in the browser's site settings.",
  };

  return (
    <div className="text-sm">
      {state === "on" ? (
        <button onClick={turnOff} className="rounded-lg border border-rule px-3 py-1.5 text-ink-2 hover:text-ink">
          Phone alerts on · turn off
        </button>
      ) : state === "off" ? (
        <button onClick={turnOn} className="rounded-lg bg-accent px-3 py-1.5 font-medium text-accent-ink">
          Turn on phone alerts
        </button>
      ) : null}
      {hint[state] && <p className="max-w-xs text-xs text-ink-3">{hint[state]}</p>}
      {msg && <p className="mt-1 max-w-xs text-xs text-ink-3">{msg}</p>}
    </div>
  );
}

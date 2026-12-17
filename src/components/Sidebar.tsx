"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { signOut } from "@/app/login/actions";

interface Conv {
  id: string;
  title: string;
  pinned: boolean;
  updated_at: string;
}

const NAV = [
  { href: "/notifications", label: "Notifications", hint: "Emails & updates" },
  { href: "/teach", label: "Teach JohnsAI", hint: "Questions for you" },
  { href: "/knowledge", label: "Knowledge", hint: "What it has learned" },
  { href: "/profile", label: "Profile", hint: "Who John is" },
  { href: "/orders", label: "Order checker", hint: "Before the factory" },
  { href: "/files", label: "Files", hint: "Uploaded documents" },
  { href: "/settings", label: "Settings", hint: "Gmail, Airtable, n8n" },
];

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const [convs, setConvs] = useState<Conv[]>([]);
  const [q, setQ] = useState("");
  const [unread, setUnread] = useState(0);

  // Unread notifications badge: checked every minute and whenever the inbox changes.
  useEffect(() => {
    const check = () =>
      fetch("/api/notifications?count=1")
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => j && setUnread(j.unread))
        .catch(() => {});
    check();
    const t = setInterval(check, 60_000);
    window.addEventListener("johnsai:notifications-changed", check);
    return () => {
      clearInterval(t);
      window.removeEventListener("johnsai:notifications-changed", check);
    };
  }, [pathname]);

  const load = useCallback(async () => {
    const r = await fetch("/api/conversations");
    if (r.ok) setConvs((await r.json()).conversations);
  }, []);

  useEffect(() => {
    // Data fetch on mount/filter change; state is set after the request returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const h = () => load();
    window.addEventListener("johnsai:chats-changed", h);
    return () => window.removeEventListener("johnsai:chats-changed", h);
  }, [load, pathname]);

  const shown = convs.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()));

  async function remove(id: string) {
    if (!confirm("Delete this chat?")) return;
    await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    await load();
    if (pathname === `/c/${id}`) router.push("/");
  }

  async function togglePin(c: Conv) {
    await fetch(`/api/conversations/${c.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pinned: !c.pinned }),
    });
    await load();
  }

  return (
    <>
      <div
        className={`fixed inset-0 z-30 bg-black/30 md:hidden ${open ? "block" : "hidden"}`}
        onClick={onClose}
        aria-hidden
      />
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-rule bg-paper-2 transition-transform md:static md:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <Link href="/" onClick={onClose} className="font-serif text-xl font-semibold tracking-tight text-ink">
            John<span className="text-accent">s</span>AI
          </Link>
          <button onClick={onClose} className="rounded p-1 text-ink-3 md:hidden" aria-label="Close menu">
            ✕
          </button>
        </div>

        <div className="px-3">
          <button
            onClick={() => {
              onClose();
              router.push(`/?new=${Date.now()}`);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-ink hover:opacity-90"
          >
            + New chat
          </button>
        </div>

        <nav className="mt-4 space-y-0.5 px-2">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              onClick={onClose}
              className={`block rounded-md px-3 py-1.5 text-sm ${
                pathname.startsWith(n.href) ? "bg-card font-medium text-ink shadow-sm" : "text-ink-2 hover:bg-card/60"
              }`}
            >
              {n.label}
              {n.href === "/notifications" && unread > 0 ? (
                <span className="ml-2 rounded-full bg-accent px-1.5 py-0.5 text-[11px] font-semibold text-accent-ink" aria-label={`${unread} unread`}>
                  {unread > 99 ? "99+" : unread}
                </span>
              ) : (
                <span className="ml-2 text-xs text-ink-3">{n.hint}</span>
              )}
            </Link>
          ))}
        </nav>

        <div className="stitch mx-4 my-4" />

        <div className="px-3">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chats"
            className="w-full rounded-md border border-rule bg-card px-2.5 py-1.5 text-sm text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
          />
        </div>

        <ul className="mt-2 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {shown.map((c) => (
            <li key={c.id} className="group relative">
              <Link
                href={`/c/${c.id}`}
                onClick={onClose}
                className={`block truncate rounded-md py-1.5 pr-14 pl-3 text-sm ${
                  pathname === `/c/${c.id}` ? "bg-card font-medium text-ink shadow-sm" : "text-ink-2 hover:bg-card/60"
                }`}
              >
                {c.pinned && <span className="mr-1 text-accent">•</span>}
                {c.title}
              </Link>
              <div className="absolute top-1 right-1 hidden gap-1 group-hover:flex">
                <button onClick={() => togglePin(c)} className="rounded px-1 text-xs text-ink-3 hover:text-ink" title={c.pinned ? "Unpin" : "Pin"}>
                  {c.pinned ? "Unpin" : "Pin"}
                </button>
                <button onClick={() => remove(c.id)} className="rounded px-1 text-xs text-ink-3 hover:text-bad" title="Delete">
                  ✕
                </button>
              </div>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-2 text-xs text-ink-3">No chats yet.</li>}
        </ul>

        <form action={signOut} className="border-t border-rule p-3">
          <button className="text-xs text-ink-3 hover:text-ink">Sign out</button>
        </form>
      </aside>
    </>
  );
}

"use client";

import { Suspense, useActionState, useState } from "react";
import { useSearchParams } from "next/navigation";
import { sendLink, signInWithPassword } from "./actions";

const input =
  "w-full rounded-lg border border-rule bg-paper px-3 py-2 text-ink focus:border-accent focus:outline-none";

function LoginForm() {
  const [mode, setMode] = useState<"password" | "link">("password");
  const [pwState, pwAction, pwPending] = useActionState(signInWithPassword, null);
  const [linkState, linkAction, linkPending] = useActionState(sendLink, null);
  const params = useSearchParams();
  const notAllowed = params.get("error") === "not-allowed";

  return (
    <div className="w-full max-w-sm rounded-2xl border border-rule bg-card p-8 shadow-sm">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">
        John<span className="text-accent">s</span>AI
      </h1>
      <p className="mt-1 text-sm text-ink-2">Private assistant for John Tailor and Sesanova.</p>
      <div className="stitch my-6" />

      {mode === "password" ? (
        <form action={pwAction} className="space-y-3">
          <label className="block text-sm font-medium" htmlFor="email">Email</label>
          <input id="email" name="email" type="email" required autoComplete="email" className={input} />
          <label className="block text-sm font-medium" htmlFor="password">Password</label>
          <input id="password" name="password" type="password" required autoComplete="current-password" className={input} />
          <button disabled={pwPending} className="w-full rounded-lg bg-accent px-3 py-2 font-medium text-accent-ink disabled:opacity-50">
            {pwPending ? "Signing in…" : "Sign in"}
          </button>
          {pwState?.message && <p className="text-sm text-bad">{pwState.message}</p>}
        </form>
      ) : (
        <form action={linkAction} className="space-y-3">
          <label className="block text-sm font-medium" htmlFor="email-link">Email</label>
          <input id="email-link" name="email" type="email" required autoComplete="email" className={input} />
          <button disabled={linkPending} className="w-full rounded-lg bg-accent px-3 py-2 font-medium text-accent-ink disabled:opacity-50">
            {linkPending ? "Sending…" : "Email me a sign-in link"}
          </button>
          {linkState?.message && <p className="text-sm text-ink-2">{linkState.message}</p>}
        </form>
      )}

      <button
        type="button"
        onClick={() => setMode(mode === "password" ? "link" : "password")}
        className="mt-4 text-sm text-ink-3 underline hover:text-ink"
      >
        {mode === "password" ? "Use an email link instead" : "Use a password instead"}
      </button>
      {notAllowed && <p className="mt-4 text-sm text-bad">This account isn&apos;t allowed to use JohnsAI.</p>}
    </div>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}

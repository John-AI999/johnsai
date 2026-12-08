"use client";

import { useActionState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { sendLink } from "./actions";

function LoginForm() {
  const [state, action, pending] = useActionState(sendLink, null);
  const params = useSearchParams();
  const notAllowed = params.get("error") === "not-allowed";

  return (
    <div className="w-full max-w-sm rounded-2xl border border-rule bg-card p-8 shadow-sm">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">
        John<span className="text-accent">s</span>AI
      </h1>
      <p className="mt-1 text-sm text-ink-2">Private assistant for John Tailor and Sesanova.</p>
      <div className="stitch my-6" />
      <form action={action} className="space-y-3">
        <label className="block text-sm font-medium" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-ink focus:border-accent focus:outline-none"
        />
        <button
          disabled={pending}
          className="w-full rounded-lg bg-accent px-3 py-2 font-medium text-accent-ink disabled:opacity-50"
        >
          {pending ? "Sending…" : "Email me a sign-in link"}
        </button>
      </form>
      {state?.message && <p className="mt-4 text-sm text-ink-2">{state.message}</p>}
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

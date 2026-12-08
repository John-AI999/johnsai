"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { authClient } from "@/lib/db/supabase";
import { env } from "@/lib/env";

export async function sendLink(_prev: { message: string } | null, form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  // Same reply whether or not the email is allowed, so the page doesn't reveal who can sign in.
  const reply = { message: "If this email is allowed, a sign-in link is on its way. Check your inbox." };
  if (!email || !env.allowedEmails().includes(email)) return reply;
  const h = await headers();
  const origin = process.env.APP_URL ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const supabase = await authClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${origin}/auth/callback`, shouldCreateUser: true },
  });
  if (error) return { message: `Could not send the link: ${error.message}` };
  return reply;
}

export async function signOut() {
  const supabase = await authClient();
  await supabase.auth.signOut();
  redirect("/login");
}

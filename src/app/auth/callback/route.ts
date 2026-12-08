import { NextResponse } from "next/server";
import { authClient } from "@/lib/db/supabase";
import { env } from "@/lib/env";

/** Magic-link landing: exchange the code for a session, then re-check the allow-list. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const supabase = await authClient();
  if (code) await supabase.auth.exchangeCodeForSession(code);
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  if (!email || !env.allowedEmails().includes(email)) {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL("/login?error=not-allowed", url.origin));
  }
  return NextResponse.redirect(new URL("/", url.origin));
}

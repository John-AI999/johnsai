import "server-only";
import { authClient } from "@/lib/db/supabase";
import { env } from "@/lib/env";

export class AuthError extends Error {}

/** Returns the signed-in, allowed user's email, or null. */
export async function currentUserEmail(): Promise<string | null> {
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  if (!email || !env.allowedEmails().includes(email)) return null;
  return email;
}

/**
 * Guard for API routes. Accepts either a signed-in allowed user, or the
 * JOHNSAI_API_KEY bearer token (for n8n workflows and server scripts).
 */
export async function requireUser(req?: Request): Promise<string> {
  const key = env.apiKey();
  const header = req?.headers.get("authorization");
  if (key && header === `Bearer ${key}`) return env.allowedEmails()[0];
  const email = await currentUserEmail();
  if (!email) throw new AuthError("Not signed in");
  return email;
}

export function unauthorized() {
  return Response.json({ error: "Unauthorized" }, { status: 401 });
}

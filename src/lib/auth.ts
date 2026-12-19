import "server-only";
import { authClient } from "@/lib/db/supabase";
import { env } from "@/lib/env";

export class AuthError extends Error {}

// Checking a session with Supabase is a network round trip. A session that was
// checked in the last few minutes is trusted again (saves ~0.1–0.3 s per request).
const g = globalThis as unknown as { __johnsaiSessions?: Map<string, { email: string; until: number }> };
const SESSIONS = (g.__johnsaiSessions ??= new Map());
const SESSION_TTL_MS = 5 * 60 * 1000;

async function sessionKey(): Promise<string | null> {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  const parts = jar
    .getAll()
    .filter((c) => c.name.includes("auth-token"))
    .map((c) => `${c.name}=${c.value}`)
    .sort()
    .join(";");
  if (!parts) return null;
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(parts).digest("hex");
}

/** Returns the signed-in, allowed user's email, or null. */
export async function currentUserEmail(): Promise<string | null> {
  const key = await sessionKey().catch(() => null);
  const hit = key ? SESSIONS.get(key) : undefined;
  if (hit && hit.until > Date.now()) return hit.email;
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  if (!email || !env.allowedEmails().includes(email)) return null;
  if (key) {
    if (SESSIONS.size > 100) SESSIONS.clear();
    SESSIONS.set(key, { email, until: Date.now() + SESSION_TTL_MS });
  }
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

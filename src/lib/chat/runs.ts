import "server-only";
import { db } from "@/lib/db/supabase";

/*
 * ai_chat_runs: one row per reply attempt. Gives every reply a request id
 * ("Ref" in the UI), makes retries idempotent, and records where and why a
 * reply failed. If migration 0008 is missing, every function quietly does
 * nothing and chat still works (without recovery).
 */

export interface RunRow {
  id: string;
  conversation_id: string;
  user_message_id: string;
  attempt: number;
  status: "running" | "done" | "error" | "stopped" | "interrupted";
  stage: string;
  provider: string | null;
  model: string | null;
  assistant_message_id: string | null;
  partial_text: string | null;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}

let available: boolean | null = null;

async function ok() {
  if (available !== null) return available;
  const { error } = await db().from("ai_chat_runs").select("id").limit(1);
  available = !error;
  if (error) console.error("ai_chat_runs missing — run supabase/migrations/0008_chat_runs.sql for reliable chat");
  return available;
}

export async function latestRun(userMessageId: string): Promise<RunRow | null> {
  if (!(await ok())) return null;
  const { data } = await db().from("ai_chat_runs").select("*").eq("user_message_id", userMessageId).order("attempt", { ascending: false }).limit(1).maybeSingle();
  return (data as RunRow) ?? null;
}

export async function runById(id: string): Promise<RunRow | null> {
  if (!(await ok())) return null;
  const { data } = await db().from("ai_chat_runs").select("*").eq("id", id).maybeSingle();
  return (data as RunRow) ?? null;
}

export async function createRun(conversationId: string, userMessageId: string, attempt: number, id?: string): Promise<string | null> {
  if (!(await ok())) return null;
  const { data, error } = await db()
    .from("ai_chat_runs")
    .insert({ ...(id ? { id } : {}), conversation_id: conversationId, user_message_id: userMessageId, attempt })
    .select("id")
    .single();
  if (error) {
    console.error("createRun", error.message);
    return null;
  }
  await db().from("ai_conversations").update({ active_run_id: data.id }).eq("id", conversationId);
  return data.id as string;
}

export async function updateRun(id: string | null, patch: Partial<Omit<RunRow, "id">> & { error_detail?: unknown }) {
  if (!id) return;
  const { error } = await db().from("ai_chat_runs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) console.error("updateRun", error.message);
}

export async function finishRun(id: string | null, conversationId: string, patch: Partial<Omit<RunRow, "id">> & { error_detail?: unknown }) {
  if (!id) return;
  await updateRun(id, { ...patch, finished_at: new Date().toISOString() });
  // Clear the active marker only if it still points at this run.
  await db().from("ai_conversations").update({ active_run_id: null }).eq("id", conversationId).eq("active_run_id", id);
}

export async function activeRunId(conversationId: string): Promise<string | null> {
  if (!(await ok())) return null;
  const { data } = await db().from("ai_conversations").select("active_run_id").eq("id", conversationId).maybeSingle();
  return (data?.active_run_id as string | null) ?? null;
}

export async function lastRunFor(conversationId: string): Promise<RunRow | null> {
  if (!(await ok())) return null;
  const { data } = await db().from("ai_chat_runs").select("*").eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data as RunRow) ?? null;
}

/** A short, readable reason from a provider error. */
export function shortError(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e);
  if (/abort/i.test(msg)) return "stopped";
  if (/rate.?limit|429/i.test(msg)) return "the AI service is busy (rate limit)";
  if (/overloaded|529|503/i.test(msg)) return "the AI service is overloaded";
  if (/api.?key|401|403|unauthori/i.test(msg)) return "an API key was rejected";
  if (/timeout|timed out|ETIMEDOUT/i.test(msg)) return "the AI service timed out";
  if (/fetch failed|ECONN|ENOTFOUND|socket/i.test(msg)) return "the server couldn't reach the AI service";
  return msg.slice(0, 160);
}

import "server-only";
import { db } from "@/lib/db/supabase";

/** n8n workflows that JohnsAI may start, registered on the Settings page. */

export interface Workflow {
  id: string;
  name: string;
  description: string;
  webhook_url: string;
  needs_approval: boolean;
  active: boolean;
}

export async function listWorkflows(activeOnly = true): Promise<Workflow[]> {
  let q = db().from("ai_workflows").select("id, name, description, webhook_url, needs_approval, active").order("name");
  if (activeOnly) q = q.eq("active", true);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as Workflow[];
}

export async function getWorkflow(name: string): Promise<Workflow | null> {
  const { data } = await db().from("ai_workflows").select("*").ilike("name", name).eq("active", true).maybeSingle();
  return (data as Workflow) ?? null;
}

/** POSTs { input, source: "johnsai" } to the workflow's webhook and returns its reply. */
export async function runWorkflow(w: Workflow, input: Record<string, unknown>) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (process.env.N8N_WEBHOOK_SECRET) headers["x-johnsai-secret"] = process.env.N8N_WEBHOOK_SECRET;
  const r = await fetch(w.webhook_url, {
    method: "POST",
    headers,
    body: JSON.stringify({ input, source: "johnsai", workflow: w.name }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Workflow "${w.name}" failed (${r.status}): ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    return { reply: text.slice(0, 4000) };
  }
}

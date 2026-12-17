import "server-only";
import { z } from "zod";
import { db } from "@/lib/db/supabase";
import * as google from "@/lib/integrations/google";
import * as airtable from "@/lib/integrations/airtable";
import { getWorkflow, runWorkflow } from "@/lib/integrations/n8n";

/**
 * Anything that sends or changes something outside JohnsAI goes through here:
 * the assistant only PROPOSES (a row in ai_pending_actions, shown as a card in
 * the chat); it runs only when John presses Approve, with exactly the payload
 * on the card (plus any edits he made to the email text).
 */

const Email = z.object({
  to: z.string().min(3),
  cc: z.string().optional(),
  subject: z.string(),
  body: z.string().min(1),
  reply_to_thread_id: z.string().optional(),
});
const Event = z.object({
  title: z.string().min(1),
  start: z.string(),
  end: z.string(),
  description: z.string().optional(),
  location: z.string().optional(),
  attendees: z.array(z.string()).optional(),
});

export const ACTIONS = {
  gmail_send: { label: "Send email", schema: Email },
  calendar_create: { label: "Create calendar event", schema: Event },
  calendar_update: { label: "Change calendar event", schema: z.object({ event_id: z.string(), changes: Event.partial() }) },
  calendar_delete: { label: "Cancel calendar event", schema: z.object({ event_id: z.string(), title: z.string().optional() }) },
  airtable_create: {
    label: "Add Airtable record",
    schema: z.object({ base_id: z.string(), table: z.string(), fields: z.record(z.string(), z.unknown()) }),
  },
  airtable_update: {
    label: "Update Airtable record",
    schema: z.object({ base_id: z.string(), table: z.string(), record_id: z.string(), fields: z.record(z.string(), z.unknown()), before: z.record(z.string(), z.unknown()).optional() }),
  },
  workflow_run: { label: "Run workflow", schema: z.object({ workflow: z.string(), input: z.record(z.string(), z.unknown()) }) },
} as const;

export type ActionType = keyof typeof ACTIONS;

/** JSON with sorted keys (Postgres jsonb does not keep key order). */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

export async function proposeAction(type: ActionType, summary: string, payload: unknown, conversationId?: string) {
  const parsed = ACTIONS[type].schema.safeParse(payload);
  if (!parsed.success) return { error: `Invalid ${type}: ${parsed.error.issues[0]?.message}` };
  // A retried reply must not create a second approval card for the same thing.
  if (conversationId) {
    const since = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: open } = await db()
      .from("ai_pending_actions")
      .select("id, payload")
      .eq("conversation_id", conversationId)
      .eq("type", type)
      .eq("status", "pending")
      .gte("created_at", since);
    const same = (open ?? []).find((a) => stableJson(a.payload) === stableJson(parsed.data));
    if (same)
      return {
        pendingActionId: same.id as string,
        status: "awaiting_approval",
        note: "This was already prepared and is waiting for John's approval. Don't prepare it again.",
      };
  }
  const { data, error } = await db()
    .from("ai_pending_actions")
    .insert({ type, summary, payload: parsed.data, conversation_id: conversationId ?? null })
    .select("id")
    .single();
  if (error) return { error: error.message };
  return {
    pendingActionId: data.id as string,
    status: "awaiting_approval",
    note: "Nothing has happened yet. A card is shown to John; it runs only if he presses Approve. Tell him to review it.",
  };
}

async function execute(type: ActionType, payload: Record<string, unknown>) {
  switch (type) {
    case "gmail_send":
      return google.gmailSend(Email.parse(payload));
    case "calendar_create":
      return google.calendarCreate(Event.parse(payload));
    case "calendar_update": {
      const p = ACTIONS.calendar_update.schema.parse(payload);
      return google.calendarUpdate(p.event_id, p.changes);
    }
    case "calendar_delete":
      return google.calendarDelete(ACTIONS.calendar_delete.schema.parse(payload).event_id);
    case "airtable_create": {
      const p = ACTIONS.airtable_create.schema.parse(payload);
      return airtable.createRecord(p.base_id, p.table, p.fields);
    }
    case "airtable_update": {
      const p = ACTIONS.airtable_update.schema.parse(payload);
      return airtable.updateRecord(p.base_id, p.table, p.record_id, p.fields);
    }
    case "workflow_run": {
      const p = ACTIONS.workflow_run.schema.parse(payload);
      const w = await getWorkflow(p.workflow);
      if (!w) throw new Error(`No active workflow named "${p.workflow}"`);
      return runWorkflow(w, p.input);
    }
  }
}

/** John's decision. Only a pending action can run, and only once. */
export async function decide(id: string, decision: "approve" | "cancel", edits?: Record<string, unknown>) {
  const { data: cur, error: e0 } = await db().from("ai_pending_actions").select("*").eq("id", id).single();
  if (e0 || !cur) throw new Error("Action not found");
  if (cur.status !== "pending") return cur;

  if (decision === "cancel") {
    const { data } = await db()
      .from("ai_pending_actions")
      .update({ status: "cancelled", decided_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "pending")
      .select("*")
      .single();
    return data ?? cur;
  }

  // Only the email's visible text can be edited on the card.
  let payload = cur.payload as Record<string, unknown>;
  if (edits && cur.type === "gmail_send") {
    const allowedEdits = Object.fromEntries(Object.entries(edits).filter(([k]) => ["to", "cc", "subject", "body"].includes(k)));
    payload = { ...payload, ...allowedEdits };
  }
  const check = ACTIONS[cur.type as ActionType]?.schema.safeParse(payload);
  if (!check?.success) throw new Error(`The action is not valid: ${check?.error.issues[0]?.message ?? cur.type}`);

  // Claim it atomically so a double click cannot run it twice.
  const { data: claimed } = await db()
    .from("ai_pending_actions")
    .update({ status: "running", payload, decided_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (!claimed) return (await db().from("ai_pending_actions").select("*").eq("id", id).single()).data;

  try {
    const result = await execute(cur.type as ActionType, payload);
    const { data } = await db().from("ai_pending_actions").update({ status: "done", result }).eq("id", id).select("*").single();
    return data;
  } catch (e) {
    const { data } = await db()
      .from("ai_pending_actions")
      .update({ status: "failed", error: e instanceof Error ? e.message : String(e) })
      .eq("id", id)
      .select("*")
      .single();
    return data;
  }
}

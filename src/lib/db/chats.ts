import "server-only";
import type { UIMessage } from "ai";
import { db } from "./supabase";

/** One database call: insert a new chat, or touch an existing one. */
export async function ensureConversation(id: string, userEmail: string, firstText: string, mode: string, isNew = false) {
  const touch = () => db().from("ai_conversations").update({ model_mode: mode, updated_at: new Date().toISOString() }).eq("id", id).select("id");
  if (!isNew) {
    const { data } = await touch();
    if (data?.length) return;
  }
  const title = firstText.replace(/\s+/g, " ").trim().slice(0, 60) || "New chat";
  const { error } = await db().from("ai_conversations").insert({ id, user_email: userEmail, title, model_mode: mode });
  if (error && /duplicate|unique/i.test(error.message)) {
    await touch();
    return;
  }
  if (error) throw new Error(error.message);
}

export async function saveMessages(conversationId: string, messages: UIMessage[], modelUsed?: string) {
  // position = place in the conversation, so reloading always shows the same order.
  const rows = messages
    .map((m, position) => ({ m, position }))
    .filter(({ m }) => m.id && (m.role === "user" || m.role === "assistant"))
    .map(({ m, position }, i, arr) => ({
      id: m.id,
      conversation_id: conversationId,
      role: m.role,
      parts: m.parts,
      position,
      meta: (m.metadata as Record<string, unknown> | undefined) ?? null,
      // Keep each reply's own model badge; the newest reply gets the model that just answered.
      model_used:
        m.role !== "assistant"
          ? null
          : i === arr.length - 1
            ? (modelUsed ?? null)
            : ((m.metadata as { model?: string } | undefined)?.model ?? null),
    }));
  if (!rows.length) return;
  let { error } = await db().from("ai_messages").upsert(rows, { onConflict: "id" });
  if (error && /meta/.test(error.message)) {
    // Database is missing migration 0007: save without message metadata.
    ({ error } = await db().from("ai_messages").upsert(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "meta"))), { onConflict: "id" }));
  }
  if (error && /position/.test(error.message)) {
    // Database is missing migration 0003: still save the chat, just without the order column.
    console.error("ai_messages.position is missing — run supabase/migrations/0003_message_order.sql");
    ({ error } = await db().from("ai_messages").upsert(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "position"))), { onConflict: "id" }));
  }
  if (error) console.error("saveMessages", error.message);
}

export async function loadMessages(conversationId: string): Promise<UIMessage[]> {
  type Row = { id: string; role: string; parts: unknown; model_used: string | null; meta?: Record<string, unknown> | null };
  const q = (cols: string) => db().from("ai_messages").select(cols).eq("conversation_id", conversationId);
  const ordered = (cols: string) => q(cols).order("position", { ascending: true, nullsFirst: true }).order("created_at", { ascending: true });
  let res = await ordered("id, role, parts, model_used, meta");
  if (res.error) res = await ordered("id, role, parts, model_used"); // before migration 0007
  if (res.error) {
    console.error("loadMessages", res.error.message);
    res = await q("id, role, parts, model_used").order("created_at", { ascending: true }); // before 0003
  }
  const data = (res.data ?? []) as unknown as Row[];
  return data.map((r) => ({
    id: r.id,
    role: r.role,
    parts: r.parts,
    metadata: r.meta ?? (r.model_used ? { model: r.model_used } : undefined),
  })) as UIMessage[];
}

export async function listConversations(userEmail: string) {
  const { data } = await db()
    .from("ai_conversations")
    .select("id, title, pinned, updated_at")
    .eq("user_email", userEmail)
    .order("pinned", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(100);
  return data ?? [];
}

import type { UIMessage } from "ai";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { ensureConversation, saveMessages } from "@/lib/db/chats";

type Ctx = { params: Promise<{ id: string }> };

interface Note {
  id: string;
  kind: string;
  title: string;
  summary: string;
  category: string | null;
  priority: string;
  data: { thread_id?: string; message_id?: string; from?: string; subject?: string; suggested_action?: string; needs_reply?: boolean };
  conversation_id: string | null;
}

/** The first message of the chat: the notification, written so JohnsAI has the context. */
function opening(n: Note): string {
  const d = n.data ?? {};
  if (n.kind === "email") {
    const head = [
      `**New email**${n.category ? ` · ${n.category}` : ""}${n.priority === "urgent" ? " · urgent" : ""}`,
      d.from ? `**From:** ${d.from}` : null,
      `**Subject:** ${d.subject ?? n.title}`,
    ]
      .filter(Boolean)
      .join("  \n"); // markdown line breaks
    return [
      head,
      "",
      n.summary,
      d.suggested_action ? `\n**Suggested:** ${d.suggested_action}` : null,
      d.thread_id ? `\n_Gmail thread: \`${d.thread_id}\`_` : null,
      "",
      "Tell me what to do — for example *reply that it ships Friday*, *draft a polite no*, *check the order first*, or *ignore*.",
    ]
      .filter((l) => l !== null)
      .join("\n");
  }
  return [`**${n.title}**`, "", n.summary, "", "What would you like me to do with this?"].join("\n");
}

/** Opens a notification as a chat (or returns the chat it was already opened in). */
export const POST = guarded<Ctx>(async (_req, email, { params }) => {
  const { id } = await params;
  const { data: n } = await db().from("ai_notifications").select("*").eq("id", id).maybeSingle<Note>();
  if (!n) return Response.json({ error: "Notification not found" }, { status: 404 });

  if (n.conversation_id) {
    const { data: exists } = await db().from("ai_conversations").select("id").eq("id", n.conversation_id).maybeSingle();
    if (exists) {
      await db().from("ai_notifications").update({ read_at: new Date().toISOString() }).eq("id", id).is("read_at", null);
      return Response.json({ conversationId: n.conversation_id });
    }
  }

  const conversationId = crypto.randomUUID();
  await ensureConversation(conversationId, email, n.title, "auto");
  const first: UIMessage = { id: `msg-notif-${n.id}`, role: "assistant", parts: [{ type: "text", text: opening(n) }] };
  await saveMessages(conversationId, [first]);
  await db().from("ai_notifications").update({ conversation_id: conversationId, read_at: new Date().toISOString() }).eq("id", id);
  return Response.json({ conversationId });
});

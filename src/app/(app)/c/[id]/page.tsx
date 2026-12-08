import { notFound } from "next/navigation";
import { Chat } from "@/components/Chat";
import { currentUserEmail } from "@/lib/auth";
import { db } from "@/lib/db/supabase";
import { loadMessages } from "@/lib/db/chats";


export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const email = await currentUserEmail();
  const { data } = await db()
    .from("ai_conversations")
    .select("id, model_mode")
    .eq("id", id)
    .eq("user_email", email ?? "")
    .maybeSingle();
  if (!data) notFound();
  const messages = await loadMessages(id);
  return <Chat key={id} id={id} initialMessages={messages} initialMode={data.model_mode} />;
}

import { Chat } from "@/components/Chat";


export default async function NewChatPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const sp = await searchParams;
  const id = crypto.randomUUID();
  return <Chat key={sp.new ?? id} id={id} initialMessages={[]} />;
}

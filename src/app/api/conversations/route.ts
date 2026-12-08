import { guarded } from "@/lib/api";
import { listConversations } from "@/lib/db/chats";

export const GET = guarded(async (_req, email) => Response.json({ conversations: await listConversations(email) }));

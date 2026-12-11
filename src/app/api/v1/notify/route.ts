import { guarded } from "@/lib/api";
import { notify, NotifyInput } from "@/lib/notifications";
import "@/lib/push"; // registers the push sender

/**
 * For n8n and other automations:
 *   POST /api/v1/notify   Authorization: Bearer <JOHNSAI_API_KEY>
 *   { "title": "...", "summary": "...", "kind": "email", "category": "Orders", "priority": "urgent",
 *     "data": { "thread_id": "...", "from": "...", "subject": "..." } }
 */
export const POST = guarded(async (req) => {
  const parsed = NotifyInput.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid" }, { status: 400 });
  const id = await notify(parsed.data);
  return Response.json({ id });
});

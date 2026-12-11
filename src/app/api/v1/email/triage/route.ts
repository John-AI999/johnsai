import { guarded } from "@/lib/api";
import { triageEmail, TriageInput } from "@/lib/email-triage";

export const maxDuration = 120;

/**
 * For n8n's Gmail Trigger:
 *   POST /api/v1/email/triage   Authorization: Bearer <JOHNSAI_API_KEY>
 *   { "message_id": "{{$json.id}}" }       (JohnsAI reads the email itself), or
 *   { "from": "...", "subject": "...", "text": "...", "thread_id": "..." }
 * Categorises, summarises, labels "JohnsAI/<Category>" in Gmail and notifies John when needed.
 * It never replies or sends anything.
 */
export const POST = guarded(async (req) => {
  const parsed = TriageInput.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid" }, { status: 400 });
  try {
    return Response.json(await triageEmail(parsed.data));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
});

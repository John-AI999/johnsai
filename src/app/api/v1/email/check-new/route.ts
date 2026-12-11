import { z } from "zod";
import { guarded } from "@/lib/api";
import { checkNewEmails } from "@/lib/email-triage";

export const maxDuration = 300;

const Body = z.object({ query: z.string().max(300).optional(), max: z.number().int().min(1).max(30).optional() });

/**
 * For an n8n Schedule Trigger (e.g. every 5 minutes):
 *   POST /api/v1/email/check-new   {}   or   { "query": "in:inbox newer_than:1d", "max": 20 }
 * Sorts every inbox email JohnsAI hasn't seen yet. Needs Gmail connected in JohnsAI Settings.
 */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Invalid" }, { status: 400 });
  try {
    return Response.json(await checkNewEmails(parsed.data));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
});

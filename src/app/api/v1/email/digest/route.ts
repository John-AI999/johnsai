import { z } from "zod";
import { guarded } from "@/lib/api";
import { emailDigest } from "@/lib/email-triage";

const Body = z.object({
  hours: z.number().min(1).max(168).optional(),
  notify: z.boolean().optional(),
  skip_if_empty: z.boolean().optional(),
});

/**
 * For n8n's Schedule Trigger (e.g. 9:00 and 17:00):
 *   POST /api/v1/email/digest   { "hours": 12 }
 * Builds a digest of what was triaged in that window and puts it in John's inbox.
 */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Invalid" }, { status: 400 });
  return Response.json(await emailDigest(parsed.data));
});

import { guarded } from "@/lib/api";
import { googleStatus, redirectUri } from "@/lib/integrations/google";
import { airtableConfigured, listBases } from "@/lib/integrations/airtable";
import { listWorkflows } from "@/lib/integrations/n8n";

/** Connection status for the Settings page. Never returns secrets. */
export const GET = guarded(async () => {
  const google = await googleStatus().catch(() => null);
  let airtable: { configured: boolean; bases?: { id: string; name: string }[]; error?: string } = { configured: airtableConfigured() };
  if (airtable.configured) {
    try {
      airtable = { ...airtable, bases: await listBases() };
    } catch (e) {
      airtable = { ...airtable, error: e instanceof Error ? e.message : String(e) };
    }
  }
  let redirect: string | null = null;
  try {
    redirect = redirectUri();
  } catch {}
  return Response.json({
    google: {
      configured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.ENCRYPTION_KEY),
      connected: Boolean(google),
      account: google?.account_email ?? null,
      since: google?.connected_at ?? null,
      redirectUri: redirect,
    },
    airtable,
    workflows: await listWorkflows(false),
    api: { keySet: Boolean(process.env.JOHNSAI_API_KEY), url: `${process.env.APP_URL ?? ""}/api/v1/ask` },
    timezone: process.env.APP_TIMEZONE ?? "Asia/Kolkata",
  });
});

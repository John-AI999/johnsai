import { guarded } from "@/lib/api";
import { googleStatus, redirectUri } from "@/lib/integrations/google";
import { airtableConfigured, listBases } from "@/lib/integrations/airtable";
import { listWorkflows } from "@/lib/integrations/n8n";
import { db } from "@/lib/db/supabase";

/** Which migrations look missing, checked by selecting a column each one adds. */
async function missingMigrations() {
  const checks: [string, string, string][] = [
    ["0001_johnsai_p0.sql", "ai_knowledge_items", "id"],
    ["0002_orders_view.sql", "ai_orders_v", "order_ref"],
    ["0003_message_order.sql", "ai_messages", "position"],
    ["0004_actions_integrations_crm.sql", "ai_pending_actions", "id"],
    ["0005_notifications_email.sql", "ai_notifications", "id"],
    ["0006_settings.sql", "ai_settings", "key"],
    ["0007_memory.sql", "ai_memory_runs", "id"],
    ["0008_chat_runs.sql", "ai_chat_runs", "id"],
    ["0009_interview.sql", "ai_interview_questions", "id"],
  ];
  const out: string[] = [];
  for (const [file, table, col] of checks) {
    const { error } = await db().from(table).select(col).limit(1);
    if (error) out.push(file);
  }
  return out;
}

/** Connection status for the Settings page. Never returns secrets. */
export const GET = guarded(async () => {
  const google = await googleStatus().catch(() => null);
  const missing = await missingMigrations();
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
    workflows: await listWorkflows(false).catch(() => []),
    missingMigrations: missing,
    api: { keySet: Boolean(process.env.JOHNSAI_API_KEY), url: `${process.env.APP_URL ?? ""}/api/v1/ask` },
    timezone: process.env.APP_TIMEZONE ?? "Asia/Kolkata",
  });
});

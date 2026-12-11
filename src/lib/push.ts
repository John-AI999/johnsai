import "server-only";
import * as webpush from "web-push";
import { db } from "@/lib/db/supabase";

/** Phone/browser push via the Web Push standard (VAPID keys in .env.local). */

export function pushConfigured() {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

let ready = false;
function init() {
  if (ready) return true;
  if (!pushConfigured()) return false;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? `mailto:${(process.env.ALLOWED_EMAILS ?? "admin@example.com").split(",")[0].trim()}`,
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  ready = true;
  return true;
}

export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

/** Sends to every saved device. Devices that have unsubscribed are removed. Returns how many got it. */
export async function sendPush(m: PushMessage): Promise<number> {
  if (!init()) return 0;
  const { data: subs } = await db().from("ai_push_subscriptions").select("endpoint, keys");
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: s.keys as { p256dh: string; auth: string } },
        JSON.stringify({ title: m.title, body: m.body.slice(0, 300), url: m.url ?? "/notifications", tag: m.tag }),
        { TTL: 60 * 60 * 12 },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db().from("ai_push_subscriptions").delete().eq("endpoint", s.endpoint);
      else console.error("push", code, e instanceof Error ? e.message : e);
    }
  }
  return sent;
}

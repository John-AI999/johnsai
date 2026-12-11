import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { pushConfigured, sendPush } from "@/lib/push";

/** Public key for the browser, and whether push is set up. */
export const GET = guarded(async () => {
  const { count } = await db().from("ai_push_subscriptions").select("endpoint", { count: "exact", head: true });
  return Response.json({ configured: pushConfigured(), publicKey: process.env.VAPID_PUBLIC_KEY ?? null, devices: count ?? 0 });
});

const Sub = z.object({
  action: z.enum(["subscribe", "unsubscribe", "test"]),
  subscription: z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }).optional(),
});

export const POST = guarded(async (req) => {
  const parsed = Sub.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { action, subscription } = parsed.data;
  if (action === "test") {
    const sent = await sendPush({ title: "JohnsAI", body: "Notifications are working on this device.", url: "/notifications" });
    return Response.json({ sent });
  }
  if (!subscription) return Response.json({ error: "Missing subscription" }, { status: 400 });
  if (action === "subscribe") {
    await db().from("ai_push_subscriptions").upsert({ endpoint: subscription.endpoint, keys: subscription.keys, user_agent: req.headers.get("user-agent") });
  } else {
    await db().from("ai_push_subscriptions").delete().eq("endpoint", subscription.endpoint);
  }
  return Response.json({ ok: true });
});

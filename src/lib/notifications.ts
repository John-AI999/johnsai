import "server-only";
import { z } from "zod";
import { db } from "@/lib/db/supabase";

export const NotifyInput = z.object({
  kind: z.enum(["email", "digest", "info", "alert"]).default("info"),
  title: z.string().min(1).max(200),
  summary: z.string().max(8000).default(""),
  category: z.string().max(60).nullish(),
  priority: z.enum(["low", "normal", "urgent"]).default("normal"),
  data: z.record(z.string(), z.unknown()).default({}),
  source: z.string().max(40).default("n8n"),
});
export type NotifyInput = z.infer<typeof NotifyInput>;

/** Saves a notification for John's inbox; urgent ones are also pushed to his devices. */
export async function notify(input: NotifyInput) {
  const { data, error } = await db().from("ai_notifications").insert(input).select("id, title, summary, priority").single();
  if (error) throw new Error(error.message);
  // Urgent items (or all, if PUSH_ALL_NOTIFICATIONS=true) also go to John's phone/browser.
  if (input.priority === "urgent" || process.env.PUSH_ALL_NOTIFICATIONS === "true") {
    const { sendPush } = await import("@/lib/push");
    await sendPush({ title: data.title, body: data.summary, url: "/notifications", tag: data.id }).catch((e) =>
      console.error("push failed", e instanceof Error ? e.message : e),
    );
  }
  return data.id as string;
}

export async function unreadCount() {
  const { count } = await db().from("ai_notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  return count ?? 0;
}

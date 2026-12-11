import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";

/** Inbox list. ?unread=1 for unread only; ?count=1 for just the unread count (used by the bell). */
export const GET = guarded(async (req) => {
  const url = new URL(req.url);
  const { count: unread } = await db().from("ai_notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  if (url.searchParams.get("count")) return Response.json({ unread: unread ?? 0 });
  let q = db()
    .from("ai_notifications")
    .select("id, kind, title, summary, category, priority, data, read_at, conversation_id, created_at")
    .order("created_at", { ascending: false })
    .limit(Math.min(Number(url.searchParams.get("limit") ?? 100), 300));
  if (url.searchParams.get("unread")) q = q.is("read_at", null);
  const category = url.searchParams.get("category");
  if (category) q = q.eq("category", category);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return Response.json({ notifications: data, unread: unread ?? 0 });
});

/** Mark all read. */
export const POST = guarded(async (req) => {
  const body = await req.json().catch(() => ({}));
  if (body?.action !== "read_all") return Response.json({ error: "Unknown action" }, { status: 400 });
  await db().from("ai_notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
  return Response.json({ ok: true });
});

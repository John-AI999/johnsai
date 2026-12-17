import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { createItem, ItemInput, STATUSES } from "@/lib/knowledge";

export const GET = guarded(async (req) => {
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const category = url.searchParams.get("category");
  const base = "id, category, title, content, quote, source, source_ref, source_date, confidence, rule, status, version, updated_at";
  const extra = ", importance, conversation_id, source_at, supersedes, superseded_by, valid_to, conflict_note, use_count, last_used_at, approved_at";
  const query = (cols: string) => {
    let q = db().from("ai_knowledge_items").select(cols).order("updated_at", { ascending: false }).limit(500);
    if (status && (STATUSES as readonly string[]).includes(status)) q = q.eq("status", status);
    if (category) q = q.eq("category", category);
    return q;
  };
  let { data, error } = await query(base + extra);
  if (error) ({ data, error } = await query(base)); // before migration 0007
  if (error) throw new Error(error.message);

  const counts: Record<string, number> = {};
  const { data: all } = await db().from("ai_knowledge_items").select("status");
  for (const r of all ?? []) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return Response.json({ items: data, counts });
});

/** Add one item, or many with { items: [...] } (used by import scripts). */
export const POST = guarded(async (req) => {
  const body = await req.json();
  const list = Array.isArray(body?.items) ? body.items : [body];
  const ids: string[] = [];
  for (const raw of list) {
    const parsed = ItemInput.safeParse(raw);
    if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid item" }, { status: 400 });
    ids.push(await createItem(parsed.data));
  }
  return Response.json({ ids });
});

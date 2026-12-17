import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** Earlier versions of an item, plus the items it replaced or was replaced by. */
export const GET = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const { data: item } = await db()
    .from("ai_knowledge_items")
    .select("id, title, content, version, status, supersedes, superseded_by, valid_to, source, source_ref, source_at, approved_at, conversation_id, use_count, last_used_at")
    .eq("id", id)
    .maybeSingle();
  if (!item) return Response.json({ error: "Not found" }, { status: 404 });
  const { data: versions } = await db().from("ai_knowledge_versions").select("version, title, content, status, changed_at").eq("item_id", id).order("version", { ascending: false });
  const linked = [item.supersedes, item.superseded_by].filter(Boolean) as string[];
  const { data: links } = linked.length ? await db().from("ai_knowledge_items").select("id, title, content, status, approved_at, valid_to").in("id", linked) : { data: [] };
  return Response.json({ item, versions: versions ?? [], links: links ?? [] });
});

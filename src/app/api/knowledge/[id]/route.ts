import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { ItemInput, updateItem } from "@/lib/knowledge";

type Ctx = { params: Promise<{ id: string }> };

/** Approve, reject, retire or edit an item. */
export const PATCH = guarded<Ctx>(async (req, _email, { params }) => {
  const { id } = await params;
  const raw = (await req.json()) as Record<string, unknown>;
  const parsed = ItemInput.partial().safeParse(raw);
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid" }, { status: 400 });
  // Only change what was sent: the schema's defaults (source "manual", etc.) must not
  // overwrite an item's real source when John just approves it.
  const patch = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => k in raw));
  try {
    await updateItem(id, patch);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
  return Response.json({ ok: true });
});

export const DELETE = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  await db().from("ai_knowledge_items").delete().eq("id", id);
  return Response.json({ ok: true });
});

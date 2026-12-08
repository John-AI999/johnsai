import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { BUCKET } from "@/lib/files/ingest";

type Ctx = { params: Promise<{ id: string }> };

/** Short-lived download link for the original file. */
export const GET = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const { data } = await db().from("ai_files").select("name, storage_path").eq("id", id).single();
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  const { data: signed, error } = await db().storage.from(BUCKET).createSignedUrl(data.storage_path, 300, { download: data.name });
  if (error) throw new Error(error.message);
  return Response.json({ url: signed.signedUrl });
});

export const DELETE = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const { data } = await db().from("ai_files").select("storage_path").eq("id", id).single();
  if (data) await db().storage.from(BUCKET).remove([data.storage_path]);
  await db().from("ai_files").delete().eq("id", id); // chunks cascade
  return Response.json({ ok: true });
});

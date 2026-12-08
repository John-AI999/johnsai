import "server-only";
import { db } from "@/lib/db/supabase";
import { embedTexts, toPgVector } from "@/lib/ai/embeddings";
import { chunk, extract } from "./extract";

export const BUCKET = "ai-files";
export const MAX_BYTES = 25 * 1024 * 1024;

/** Stores the original, extracts text, embeds chunks. Returns the file id. */
export async function ingestFile(userEmail: string, file: File): Promise<{ id: string; name: string; status: string; error?: string }> {
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is larger than 25 MB`);
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = file.type || "application/octet-stream";
  const path = `${userEmail}/${crypto.randomUUID()}-${file.name.replace(/[^\w.\- ]+/g, "_")}`;

  const up = await db().storage.from(BUCKET).upload(path, buf, { contentType: mime, upsert: false });
  if (up.error) throw new Error(`Storage upload failed: ${up.error.message}`);

  const { data: row, error } = await db()
    .from("ai_files")
    .insert({ user_email: userEmail, name: file.name, mime, size_bytes: file.size, storage_path: path })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  try {
    const ex = await extract(buf, mime, file.name);
    const pieces = ex.segments.flatMap((s) => chunk(s.text).map((c) => ({ content: c, meta: s.meta })));
    const vectors = await embedTexts(pieces.map((p) => `${file.name}\n${p.content}`));
    if (pieces.length) {
      const rows = pieces.map((p, i) => ({
        file_id: row.id,
        chunk_index: i,
        content: p.content,
        meta: p.meta,
        embedding: toPgVector(vectors[i]),
      }));
      for (let i = 0; i < rows.length; i += 100) {
        const ins = await db().from("ai_file_chunks").insert(rows.slice(i, i + 100));
        if (ins.error) throw new Error(ins.error.message);
      }
    }
    await db()
      .from("ai_files")
      .update({ status: "ready", extracted_text: ex.text.slice(0, 500_000), sheets: ex.sheets ?? null })
      .eq("id", row.id);
    return { id: row.id, name: file.name, status: "ready" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("ai_files").update({ status: "failed", error: msg }).eq("id", row.id);
    return { id: row.id, name: file.name, status: "failed", error: msg };
  }
}

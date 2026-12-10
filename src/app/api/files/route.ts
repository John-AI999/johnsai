import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { ingestFile } from "@/lib/files/ingest";
import { kindOf } from "@/lib/files/extract";

export const maxDuration = 300;

export const GET = guarded(async () => {
  const { data, error } = await db()
    .from("ai_files")
    .select("id, name, mime, size_bytes, status, error, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return Response.json({ files: data });
});

/** Upload up to 10 files; each is stored, extracted and embedded. */
export const POST = guarded(async (req, email) => {
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File).slice(0, 10);
  if (!files.length) return Response.json({ error: "No files" }, { status: 400 });
  const results = [];
  for (const f of files) {
    if (!kindOf(f.type, f.name)) {
      results.push({ name: f.name, status: "failed", error: f.name.toLowerCase().endsWith(".doc") ? "Old Word .doc files can't be read. Save it as .docx or PDF and upload again." : "Unsupported type. Use PDF, Word (.docx), Excel/CSV, an image or text." });
      continue;
    }
    try {
      results.push(await ingestFile(email, f));
    } catch (e) {
      results.push({ name: f.name, status: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  }
  return Response.json({ files: results });
});

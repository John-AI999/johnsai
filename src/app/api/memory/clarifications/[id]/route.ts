import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { learnFromAnswer } from "@/lib/memory/learn";

export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

/** Answer a review question (the answer becomes a draft to approve) or dismiss it. */
export const POST = guarded<Ctx>(async (req, _email, { params }) => {
  const { id } = await params;
  const parsed = z
    .object({ answer: z.string().max(4000).optional(), dismiss: z.boolean().optional(), keep: z.string().uuid().optional() })
    .safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Invalid" }, { status: 400 });
  const { data: q } = await db().from("ai_clarifications").select("question, status, item_ids").eq("id", id).maybeSingle();
  if (!q) return Response.json({ error: "Not found" }, { status: 404 });
  if (parsed.data.keep) {
    // A conflict settled with one tap: keep one item, mark the others outdated.
    const keep = parsed.data.keep;
    const others = ((q.item_ids as string[]) ?? []).filter((x) => x !== keep);
    if (!(q.item_ids as string[]).includes(keep)) return Response.json({ error: "Not part of this question" }, { status: 400 });
    const now = new Date().toISOString();
    if (others.length)
      await db().from("ai_knowledge_items").update({ status: "retired", superseded_by: keep, valid_to: now, updated_at: now }).in("id", others).eq("status", "approved");
    await db().from("ai_clarifications").update({ status: "answered", answer: `Kept ${keep}`, answered_at: now }).eq("id", id);
    return Response.json({ ok: true, retired: others.length });
  }
  if (parsed.data.dismiss) {
    await db().from("ai_clarifications").update({ status: "dismissed", answered_at: new Date().toISOString() }).eq("id", id);
    return Response.json({ ok: true });
  }
  const answer = parsed.data.answer?.trim();
  if (!answer) return Response.json({ error: "Write an answer" }, { status: 400 });
  // Mark answered first so a double tap doesn't learn it twice.
  const { data: claimed } = await db().from("ai_clarifications").update({ status: "answered", answer, answered_at: new Date().toISOString() }).eq("id", id).eq("status", "open").select("id");
  if (!claimed?.length) return Response.json({ ok: true, created: [] });
  const res = await learnFromAnswer(q.question as string, answer);
  return Response.json({ ok: true, ...res });
});

import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { loadMessages } from "@/lib/db/chats";

type Ctx = { params: Promise<{ id: string }> };

export const GET = guarded<Ctx>(async (_req, email, { params }) => {
  const { id } = await params;
  const { data } = await db().from("ai_conversations").select("id, title, model_mode").eq("id", id).eq("user_email", email).maybeSingle();
  if (!data) return Response.json({ conversation: null, messages: [] });
  return Response.json({ conversation: data, messages: await loadMessages(id) });
});

const Patch = z.object({ title: z.string().min(1).max(120).optional(), pinned: z.boolean().optional() });

export const PATCH = guarded<Ctx>(async (req, email, { params }) => {
  const { id } = await params;
  const parsed = Patch.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  await db().from("ai_conversations").update(parsed.data).eq("id", id).eq("user_email", email);
  return Response.json({ ok: true });
});

export const DELETE = guarded<Ctx>(async (_req, email, { params }) => {
  const { id } = await params;
  await db().from("ai_conversations").delete().eq("id", id).eq("user_email", email);
  return Response.json({ ok: true });
});

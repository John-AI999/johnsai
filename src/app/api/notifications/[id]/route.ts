import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";

type Ctx = { params: Promise<{ id: string }> };

const Patch = z.object({ read: z.boolean() });

export const PATCH = guarded<Ctx>(async (req, _e, { params }) => {
  const { id } = await params;
  const parsed = Patch.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  await db().from("ai_notifications").update({ read_at: parsed.data.read ? new Date().toISOString() : null }).eq("id", id);
  return Response.json({ ok: true });
});

export const DELETE = guarded<Ctx>(async (_req, _e, { params }) => {
  const { id } = await params;
  await db().from("ai_notifications").delete().eq("id", id);
  return Response.json({ ok: true });
});

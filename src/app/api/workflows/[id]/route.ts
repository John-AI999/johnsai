import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { WorkflowInput } from "@/lib/workflow-input";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = guarded<Ctx>(async (req, _e, { params }) => {
  const { id } = await params;
  const parsed = WorkflowInput.partial().safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid" }, { status: 400 });
  const { error } = await db().from("ai_workflows").update(parsed.data).eq("id", id);
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ ok: true });
});

export const DELETE = guarded<Ctx>(async (_req, _e, { params }) => {
  const { id } = await params;
  await db().from("ai_workflows").delete().eq("id", id);
  return Response.json({ ok: true });
});

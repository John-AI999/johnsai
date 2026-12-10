import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { WorkflowInput } from "@/lib/workflow-input";


export const POST = guarded(async (req) => {
  const parsed = WorkflowInput.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid" }, { status: 400 });
  const { data, error } = await db().from("ai_workflows").insert(parsed.data).select("id").single();
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ id: data.id });
});

import { z } from "zod";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db/supabase";
import { ACTIONS, decide, type ActionType } from "@/lib/actions";

type Ctx = { params: Promise<{ id: string }> };

export const maxDuration = 120;

export const GET = guarded<Ctx>(async (_req, _email, { params }) => {
  const { id } = await params;
  const { data } = await db().from("ai_pending_actions").select("*").eq("id", id).maybeSingle();
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ action: { ...data, label: ACTIONS[data.type as ActionType]?.label ?? data.type } });
});

const Body = z.object({ decision: z.enum(["approve", "cancel"]), edits: z.record(z.string(), z.unknown()).optional() });

/** Approve (runs it) or cancel. This is the only place an action is ever executed. */
export const POST = guarded<Ctx>(async (req, _email, { params }) => {
  const { id } = await params;
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  try {
    const action = await decide(id, parsed.data.decision, parsed.data.edits);
    return Response.json({ action: { ...action, label: ACTIONS[action?.type as ActionType]?.label ?? action?.type } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
});

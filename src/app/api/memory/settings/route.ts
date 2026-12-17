import { z } from "zod";
import { guarded } from "@/lib/api";
import { getSetting, putSetting } from "@/lib/settings";

/** Settings → Memory: learn automatically (default) or ask before using what was learned. */
export const GET = guarded(async () => {
  const v = await getSetting<{ autoApprove?: boolean }>("memory", { autoApprove: true });
  return Response.json({ autoApprove: v?.autoApprove !== false });
});

export const PUT = guarded(async (req) => {
  const parsed = z.object({ autoApprove: z.boolean() }).safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: "Invalid" }, { status: 400 });
  await putSetting("memory", parsed.data);
  return Response.json(parsed.data);
});

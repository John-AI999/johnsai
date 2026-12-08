import { z } from "zod";
import { guarded } from "@/lib/api";
import { runBatch, runChecksFor } from "@/lib/orders/run";

export const maxDuration = 300;

const Body = z.object({ orderRef: z.string().optional(), limit: z.number().int().min(1).max(100).optional() });

/** Check one order ({ orderRef }) or the most recent N ({ limit }). Never changes CRM data. */
export const POST = guarded(async (req) => {
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  if (parsed.data.orderRef) return Response.json({ results: await runChecksFor(parsed.data.orderRef) });
  return Response.json({ results: await runBatch(parsed.data.limit ?? 20) });
});

import { guarded } from "@/lib/api";
import { disconnectGoogle } from "@/lib/integrations/google";

export const DELETE = guarded(async () => {
  await disconnectGoogle();
  return Response.json({ ok: true });
});

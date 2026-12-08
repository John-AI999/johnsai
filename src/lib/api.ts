import "server-only";
import { AuthError, requireUser, unauthorized } from "@/lib/auth";

/** Wraps a route handler with the auth check and JSON error handling. */
export function guarded<C>(handler: (req: Request, email: string, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const email = await requireUser(req);
      return await handler(req, email, ctx);
    } catch (e) {
      if (e instanceof AuthError) return unauthorized();
      const message = e instanceof Error ? e.message : String(e);
      console.error(message);
      return Response.json({ error: message }, { status: 500 });
    }
  };
}

import { cookies } from "next/headers";
import { guarded } from "@/lib/api";
import { authUrl } from "@/lib/integrations/google";

/** Sends John to Google's consent screen. */
export const GET = guarded(async () => {
  const state = crypto.randomUUID();
  (await cookies()).set("g_oauth_state", state, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: process.env.APP_URL?.startsWith("https") });
  return Response.redirect(authUrl(state), 302);
});

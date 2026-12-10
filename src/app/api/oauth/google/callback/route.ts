import { cookies } from "next/headers";
import { guarded } from "@/lib/api";
import { connectWithCode } from "@/lib/integrations/google";

/** Google returns here after consent; tokens are stored encrypted. */
export const GET = guarded(async (req) => {
  const url = new URL(req.url);
  const back = (q: string) => Response.redirect(`${process.env.APP_URL ?? url.origin}/settings?${q}`, 302);
  const store = await cookies();
  const expected = store.get("g_oauth_state")?.value;
  store.delete("g_oauth_state");
  if (url.searchParams.get("error")) return back(`google=denied`);
  const code = url.searchParams.get("code");
  if (!code || !expected || url.searchParams.get("state") !== expected) return back("google=invalid");
  try {
    await connectWithCode(code);
    return back("google=connected");
  } catch (e) {
    return back(`google=error&message=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`);
  }
});

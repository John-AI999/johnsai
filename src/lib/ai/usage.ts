import "server-only";
import { db } from "@/lib/db/supabase";

/** Best-effort usage log; never breaks a request. */
export async function logUsage(
  provider: string,
  model: string,
  feature: string,
  tokensIn: number,
  tokensOut: number,
) {
  try {
    await db().from("ai_usage_log").insert({
      provider,
      model,
      feature,
      tokens_in: tokensIn || 0,
      tokens_out: tokensOut || 0,
    });
  } catch {
    // ignore
  }
}

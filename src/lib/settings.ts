import "server-only";
import { db } from "@/lib/db/supabase";

/** Key/value app settings in ai_settings. Missing table or key → the default. */
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const { data, error } = await db().from("ai_settings").select("value").eq("key", key).maybeSingle();
  if (error || !data) return fallback;
  return data.value as T;
}

export async function putSetting(key: string, value: unknown) {
  const { error } = await db()
    .from("ai_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message.includes("ai_settings") ? "Run supabase/migrations/0006_settings.sql first." : error.message);
}

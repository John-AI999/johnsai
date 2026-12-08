/**
 * Adds six clearly-labelled DEMO order rules so the order checker can be tried
 * before John's real rules are in. Remove them later by retiring "DEMO –" items
 * on the Knowledge page.
 *   pnpm seed:demo
 */
import { readFile } from "fs/promises";
import { createClient } from "@supabase/supabase-js";

async function main() {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const rules = JSON.parse(await readFile("data/demo-rules.json", "utf8")) as { title: string; content: string; rule: unknown }[];
  const { data: existing } = await db.from("ai_knowledge_items").select("title").like("title", "DEMO –%");
  const have = new Set((existing ?? []).map((e) => e.title));
  const rows = rules
    .filter((r) => !have.has(r.title))
    .map((r) => ({ ...r, category: "rule", source: "manual", status: "approved", approved_at: new Date().toISOString() }));
  if (!rows.length) return console.log("Demo rules already present.");
  const { error } = await db.from("ai_knowledge_items").insert(rows);
  if (error) throw new Error(error.message);
  console.log(`Added ${rows.length} demo rules.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

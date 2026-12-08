import Link from "next/link";
import { PageHeader } from "@/components/Shell";
import { db } from "@/lib/db/supabase";


const SECTIONS: [string, string][] = [
  ["business", "His businesses"],
  ["role", "His role and how he decides"],
  ["decision", "Decisions he has made"],
  ["tailoring", "Tailoring knowledge"],
  ["operations", "Operations"],
  ["people", "People he works with"],
  ["problem", "Recurring problems"],
  ["communication", "How he likes things written"],
  ["other", "Other"],
];

export default async function ProfilePage() {
  const { data } = await db()
    .from("ai_knowledge_items")
    .select("id, category, title, content, quote, source_date, confidence")
    .eq("status", "approved")
    .neq("category", "rule")
    .order("source_date", { ascending: false, nullsFirst: false });
  const { count: drafts } = await db()
    .from("ai_knowledge_items")
    .select("id", { count: "exact", head: true })
    .eq("status", "draft");

  const items = data ?? [];
  return (
    <div>
      <PageHeader title="John — Profile v0" subtitle="Built only from facts John has approved. This is what JohnsAI knows going into every chat." />
      <div className="mx-auto max-w-3xl px-4 py-6 md:px-8">
        {(drafts ?? 0) > 0 && (
          <Link href="/knowledge" className="mb-6 block rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm text-warn">
            {drafts} items are waiting for review. Approve them to add them to the profile →
          </Link>
        )}
        {items.length === 0 && (
          <p className="rounded-lg border border-dashed border-rule p-6 text-center text-sm text-ink-3">
            Nothing approved yet. Import John&apos;s AI history, then approve items on the Knowledge page.
          </p>
        )}
        {SECTIONS.map(([cat, label]) => {
          const list = items.filter((i) => i.category === cat);
          if (!list.length) return null;
          return (
            <section key={cat} className="mb-8">
              <h2 className="font-serif text-xl font-semibold">{label}</h2>
              <div className="stitch my-2" />
              <ul className="space-y-2.5">
                {list.map((i) => (
                  <li key={i.id} className="text-[15px]">
                    <span className="font-medium">{i.title}.</span> <span className="text-ink-2">{i.content}</span>
                    {i.quote && <span className="text-ink-3 italic"> — “{i.quote}”</span>}
                    {i.confidence === "unsure" && <span className="ml-1 text-xs text-warn">(unsure)</span>}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

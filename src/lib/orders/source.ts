import "server-only";
import { readFile } from "fs/promises";
import path from "path";
import { db } from "@/lib/db/supabase";
import type { NormalizedOrder } from "./checker";

/**
 * Where orders come from. Read-only, always.
 *  - "view":   the Postgres view ai_orders_v (supabase/migrations/0002_orders_view.sql),
 *              which maps the existing CRM tables to one normalized shape.
 *  - "sample": data/sample-orders.json, for demos and tests without CRM access.
 */
const SOURCE = process.env.ORDERS_SOURCE === "sample" ? "sample" : "view";

interface ViewRow {
  order_ref: string;
  customer_ref: string;
  garment: string | null;
  order_date: string | null;
  measurements: Record<string, unknown> | null;
}

function toNumbers(m: Record<string, unknown> | null): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(m ?? {})) {
    if (v === null || v === "") out[k] = null;
    else {
      const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.\-]/g, ""));
      out[k] = Number.isFinite(n) ? n : null;
    }
  }
  return out;
}

function normalize(r: ViewRow): NormalizedOrder {
  return {
    orderRef: String(r.order_ref),
    customerRef: String(r.customer_ref),
    garment: r.garment ?? "",
    orderDate: r.order_date,
    measurements: toNumbers(r.measurements),
  };
}

async function loadSample(): Promise<NormalizedOrder[]> {
  const raw = await readFile(path.join(process.cwd(), "data", "sample-orders.json"), "utf8");
  return (JSON.parse(raw) as ViewRow[]).map(normalize);
}

export async function listOrders(limit = 50): Promise<NormalizedOrder[]> {
  if (SOURCE === "sample") return (await loadSample()).slice(0, limit);
  const { data, error } = await db()
    .from("ai_orders_v")
    .select("order_ref, customer_ref, garment, order_date, measurements")
    .order("order_date", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) throw new Error(`Could not read ai_orders_v: ${error.message}`);
  return (data as ViewRow[]).map(normalize);
}

export async function getOrder(orderRef: string): Promise<NormalizedOrder | null> {
  if (SOURCE === "sample") return (await loadSample()).find((o) => o.orderRef === orderRef) ?? null;
  const { data, error } = await db()
    .from("ai_orders_v")
    .select("order_ref, customer_ref, garment, order_date, measurements")
    .eq("order_ref", orderRef)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? normalize(data as ViewRow) : null;
}

/** All items of an order: accepts "SO-1234" (every item) or "SO-1234 / 2" (one item). */
export async function findOrderItems(ref: string): Promise<NormalizedOrder[]> {
  const r = ref.trim();
  if (SOURCE === "sample") {
    const all = await loadSample();
    return all.filter((o) => o.orderRef === r || o.orderRef.startsWith(`${r} / `));
  }
  const exact = await getOrder(r);
  if (exact) return [exact];
  const safe = r.replace(/[%_]/g, "");
  const { data, error } = await db()
    .from("ai_orders_v")
    .select("order_ref, customer_ref, garment, order_date, measurements")
    .like("order_ref", `${safe} / %`)
    .limit(20);
  if (error) throw new Error(error.message);
  return (data as ViewRow[]).map(normalize);
}

/** The same customer's most recent earlier order of the same garment, for history checks. */
export async function previousOrder(o: NormalizedOrder): Promise<NormalizedOrder | null> {
  if (SOURCE === "sample") {
    const all = await loadSample();
    return (
      all
        .filter((x) => x.customerRef === o.customerRef && x.garment === o.garment && x.orderRef !== o.orderRef)
        .filter((x) => !o.orderDate || !x.orderDate || x.orderDate < o.orderDate)
        .sort((a, b) => (b.orderDate ?? "").localeCompare(a.orderDate ?? ""))[0] ?? null
    );
  }
  let q = db()
    .from("ai_orders_v")
    .select("order_ref, customer_ref, garment, order_date, measurements")
    .eq("customer_ref", o.customerRef)
    .eq("garment", o.garment)
    .neq("order_ref", o.orderRef)
    .order("order_date", { ascending: false })
    .limit(1);
  if (o.orderDate) q = q.lt("order_date", o.orderDate);
  const { data } = await q;
  return data && data[0] ? normalize(data[0] as ViewRow) : null;
}

import "server-only";
import { db } from "@/lib/db/supabase";

/**
 * Read-only access to the CRM (customers, orders, items, measurements).
 * Customer names are fine to show John. Email, phone and address are only
 * returned by customerContact(), which the assistant calls when John asks.
 */

const clean = (s: string) => s.replace(/[,()%*\\]/g, " ").replace(/\s+/g, " ").trim();
const fullName = (c: { first_name?: string | null; last_name?: string | null }) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ") || null;

export async function findCustomers(query: string, limit = 10) {
  const q = clean(query);
  if (!q) return { customers: [] };
  const words = q.split(" ").filter((w) => w.length > 1).slice(0, 4);
  const ors = [
    `customer_no.ilike.%${q}%`,
    `legacy_ref.ilike.%${q}%`,
    ...words.flatMap((w) => [`first_name.ilike.%${w}%`, `last_name.ilike.%${w}%`]),
  ].join(",");
  const { data, error } = await db()
    .from("customers")
    .select("id, customer_no, legacy_ref, first_name, last_name, city, country")
    .or(ors)
    .limit(60);
  if (error) throw new Error(error.message);

  // Rank: exact customer number, then how many of the words match the name.
  const scored = (data ?? [])
    .map((c) => {
      const name = (fullName(c) ?? "").toLowerCase();
      let score = words.filter((w) => name.includes(w.toLowerCase())).length;
      if (c.customer_no?.toLowerCase() === q.toLowerCase()) score += 10;
      return { c, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const ids = scored.map((s) => s.c.id);
  const { data: orders } = ids.length
    ? await db()
        .from("orders")
        .select("customer_id, order_no, order_date, batch_month, status")
        .in("customer_id", ids)
        .order("order_date", { ascending: false, nullsFirst: false })
        .limit(1000)
    : { data: [] };

  return {
    customers: scored.map(({ c }) => {
      const mine = (orders ?? []).filter((o) => o.customer_id === c.id);
      return {
        customer_no: c.customer_no,
        name: fullName(c),
        legacy_ref: c.legacy_ref,
        city: c.city,
        country: c.country,
        orders: mine.length,
        recent_orders: mine.slice(0, 5).map((o) => ({ order_no: o.order_no, date: o.order_date ?? o.batch_month, status: o.status })),
      };
    }),
  };
}

export async function getOrder(orderNo: string) {
  const ref = clean(orderNo).split(" / ")[0];
  const { data: orders, error } = await db()
    .from("orders")
    .select(
      "id, order_no, customer_id, batch, batch_month, order_date, status, channel, name_on_order, city_on_order, country_on_order, currency, total_amount, notes, status_changed_at",
    )
    .ilike("order_no", ref)
    .limit(2);
  if (error) throw new Error(error.message);
  const o = orders?.[0];
  if (!o) return { error: `No order ${orderNo}` };

  const [customer, items, factoryOrders, payments, history, checks, points] = await Promise.all([
    o.customer_id
      ? db().from("customers").select("customer_no, first_name, last_name, city, country").eq("id", o.customer_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db().from("order_items").select("id, item_no, garment_type, quantity, style_template, embroidery, fit_profile_ref, status").eq("order_id", o.id).order("item_no"),
    db().from("factory_orders").select("factory_order_no, ticket_no, sent_on, status, factory_id").eq("order_id", o.id),
    db().from("payments").select("kind, amount, currency, method, paid_on").eq("order_id", o.id),
    db().from("order_status_history").select("from_status, to_status, changed_at").eq("order_id", o.id).order("changed_at", { ascending: false }).limit(10),
    db().from("ai_order_checks").select("order_ref, result, flags, run_at").ilike("order_ref", `${o.order_no} /%`).order("run_at", { ascending: false }).limit(10),
    db().from("measurement_points").select("code, label_en"),
  ]);

  const label = new Map((points.data ?? []).map((p) => [p.code, p.label_en]));
  const itemRows = items.data ?? [];
  const itemIds = itemRows.map((i) => i.id);
  const [meas, design, fabrics, notes, garments] = itemIds.length
    ? await Promise.all([
        db().from("item_measurements").select("item_id, point_code, body_in, allowance_in, final_in, final_cm").in("item_id", itemIds),
        db().from("item_design_options").select("item_id, option_name, value").in("item_id", itemIds),
        db().from("item_fabrics").select("item_id, role, fabric_code, qty, note").in("item_id", itemIds),
        db().from("item_notes").select("item_id, note, created_at").in("item_id", itemIds),
        db().from("garment_types").select("code, label"),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const gLabel = new Map((garments.data ?? []).map((g) => [g.code, g.label]));

  const c = customer.data as { customer_no: string; first_name: string | null; last_name: string | null; city: string | null; country: string | null } | null;
  return {
    order_no: o.order_no,
    date: o.order_date ?? o.batch_month,
    batch: o.batch,
    status: o.status,
    channel: o.channel,
    total: o.total_amount,
    currency: o.currency,
    notes: o.notes,
    customer: c ? { customer_no: c.customer_no, name: fullName(c), city: c.city, country: c.country } : { name_on_order: o.name_on_order },
    items: itemRows.map((i) => ({
      item: `${o.order_no} / ${i.item_no}`,
      garment: gLabel.get(i.garment_type) ?? i.garment_type,
      quantity: i.quantity,
      style: i.style_template,
      embroidery: i.embroidery,
      fit_profile: i.fit_profile_ref,
      status: i.status,
      measurements: (meas.data ?? [])
        .filter((m) => m.item_id === i.id)
        .map((m) => ({ point: label.get(m.point_code) ?? m.point_code, code: m.point_code, body_in: m.body_in, allowance_in: m.allowance_in, final_in: m.final_in, final_cm: m.final_cm })),
      design: (design.data ?? []).filter((d) => d.item_id === i.id).map((d) => ({ option: d.option_name, value: d.value })),
      fabrics: (fabrics.data ?? []).filter((f) => f.item_id === i.id).map((f) => ({ role: f.role, fabric_code: f.fabric_code, qty: f.qty, note: f.note })),
      notes: (notes.data ?? []).filter((n) => n.item_id === i.id).map((n) => n.note),
    })),
    factory: factoryOrders.data ?? [],
    payments: payments.data ?? [],
    status_history: history.data ?? [],
    latest_checks: checks.data ?? [],
  };
}

export async function customerContact(customerNo: string) {
  const { data, error } = await db()
    .from("customers")
    .select("customer_no, first_name, last_name, email, phone, other_emails, other_phones, address_line, postal_code, city, country")
    .eq("customer_no", clean(customerNo))
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ?? { error: `No customer ${customerNo}` };
}

/** Any read-only question, as one SELECT. Runs as the ai_reader role (see migration 0004). */
export async function queryCrm(sql: string) {
  const { data, error } = await db().rpc("ai_run_sql", { q: sql, max_rows: 200 });
  if (error) return { error: error.message };
  const rows = data as unknown[];
  return { rows, row_count: rows.length, note: rows.length === 200 ? "Showing the first 200 rows; aggregate in SQL for totals." : undefined };
}

export const CRM_SCHEMA = `CRM tables (PostgreSQL, read-only):
customers(id, customer_no, legacy_ref, first_name, last_name, city, country, match_method, zoho_contact_id, notes, created_at)
orders(id, order_no, customer_id→customers.id, batch, batch_month date, order_date date, status, channel, name_on_order, city_on_order, country_on_order, order_sheet_file, source, currency, total_amount, zoho_deal_id, notes, created_at, status_changed_at)
order_items(id, order_id→orders.id, item_no, garment_type→garment_types.code, quantity, factory_id, style_template, embroidery, profile_id, fit_profile_ref, status)
garment_types(code, label)
item_measurements(item_id→order_items.id, point_code→measurement_points.code, body_in, allowance_in, final_in, final_cm, source_label)
measurement_points(code, label_en, label_zh, is_half, min_in, max_in)
item_design_options(item_id, option_name, value, source_label, how)
item_fabrics(item_id, role, fabric_code→fabrics.code, qty, note)
item_notes(item_id, note, created_by, created_at)
fabrics(code, supplier, description)
factories(id, name, order_format, notes)
factory_orders(order_id, factory_id, factory_order_no, ticket_no, sent_on, status)
payments(order_id, kind, amount, currency, method, paid_on)
order_status_history(order_id, from_status, to_status, changed_at, changed_by)
measurement_profiles(id, customer_id, garment_type, version, taken_on, source, source_order, is_current)
profile_measurements(profile_id, point_code, value_in, value_cm)
import_issues(kind, ref, issue, customer_id, order_no, severity, resolved)
Use order_date, falling back to batch_month when order_date is null. Email, phone and address columns are not readable here.`;

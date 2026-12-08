-- ai_orders_v: one read-only row per garment item, for the JohnsAI order checker.
--   order_ref    "<order_no> / <item_no>"
--   customer_ref customers.customer_no (never a name, phone or email)
--   garment      garment_types.label (falls back to the code)
--   order_date   orders.order_date, or the batch month when the date is missing
--   measurements { point_code: final_in } from item_measurements
-- Nothing here writes to CRM tables. Run once in the Supabase SQL editor.

create or replace view ai_orders_v
with (security_invoker = true) as
select
  o.order_no || ' / ' || coalesce(oi.item_no::text, '1')       as order_ref,
  coalesce(c.customer_no, o.customer_id::text)                  as customer_ref,
  coalesce(gt.label, oi.garment_type)                           as garment,
  coalesce(o.order_date, o.batch_month)                         as order_date,
  coalesce(
    (select jsonb_object_agg(m.point_code, m.final_in)
       from item_measurements m
      where m.item_id = oi.id and m.final_in is not null),
    '{}'::jsonb)                                                as measurements,
  o.status                                                      as order_status
from order_items oi
join orders o              on o.id = oi.order_id
left join customers c      on c.id = o.customer_id
left join garment_types gt on gt.code = oi.garment_type;

revoke all on ai_orders_v from anon, authenticated;

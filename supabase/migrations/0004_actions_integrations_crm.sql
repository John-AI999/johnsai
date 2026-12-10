-- JohnsAI phase 1b: approvals, connections, n8n workflows, read-only CRM queries.
-- Adds ai_* tables, one role (ai_reader) and one function. CRM tables are not changed.

-- 1. Actions waiting for John's approval -----------------------------------
create table if not exists ai_pending_actions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid,
  type text not null,               -- gmail_send, calendar_create, airtable_update, workflow_run, ...
  summary text not null,            -- one line shown on the card
  payload jsonb not null,           -- exactly what will be executed
  status text not null default 'pending' check (status in ('pending','running','done','failed','cancelled')),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists ai_pending_actions_status_idx on ai_pending_actions(status, created_at desc);

-- 2. Connected accounts (tokens encrypted by the app) ----------------------
create table if not exists ai_connections (
  provider text primary key,        -- 'google'
  account_email text,
  tokens_enc text not null,
  scopes text,
  connected_at timestamptz not null default now()
);

-- 3. n8n workflows JohnsAI may start ----------------------------------------
create table if not exists ai_workflows (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null default '',
  webhook_url text not null,
  needs_approval boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table ai_pending_actions enable row level security;
alter table ai_connections     enable row level security;
alter table ai_workflows       enable row level security;

-- 4. Read-only CRM access for JohnsAI's questions --------------------------
-- ai_reader may only SELECT from CRM tables. Customer and order contact
-- columns (email, phone, address) are left out; JohnsAI reads those through a
-- separate tool only when John asks for contact details.
do $$
declare
  t text;
  cols text;
begin
  if not exists (select 1 from pg_roles where rolname = 'ai_reader') then
    create role ai_reader nologin;
  end if;
  execute 'grant usage on schema public to ai_reader';

  foreach t in array array[
    'order_items', 'item_measurements', 'item_design_options', 'item_fabrics',
    'item_notes', 'measurement_points', 'measurement_profiles', 'profile_measurements', 'garment_types',
    'fabrics', 'factories', 'factory_orders', 'order_status_history', 'payments', 'import_issues',
    'attachments', 'customer_aliases'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select on public.%I to ai_reader', t);
    end if;
  end loop;

  foreach t in array array['customers', 'orders'] loop
    if to_regclass('public.' || t) is not null then
      select string_agg(quote_ident(column_name), ', ')
        into cols
        from information_schema.columns
       where table_schema = 'public' and table_name = t
         and column_name not in ('email', 'phone', 'other_emails', 'other_phones', 'address_line', 'postal_code',
                                 'email_on_order', 'phone_on_order');
      execute format('grant select (%s) on public.%I to ai_reader', cols, t);
    end if;
  end loop;

  -- so this script's user can hand the function below to ai_reader
  execute format('grant ai_reader to %I', current_user);
  execute 'grant create on schema public to ai_reader';
end $$;

create or replace function ai_run_sql(q text, max_rows int default 200)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s text := regexp_replace(btrim(q), ';\s*$', '');
  r jsonb;
begin
  if s ~ ';' then raise exception 'Only one statement is allowed'; end if;
  if lower(s) !~ '^(select|with)\s' then raise exception 'Only SELECT queries are allowed'; end if;
  if lower(s) ~ '\m(insert|update|delete|merge|truncate|alter|drop|create|grant|revoke|copy|call|do|vacuum|refresh|lock|set|reset|listen|notify)\M'
    then raise exception 'Only read-only SELECT queries are allowed'; end if;
  execute format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    s, least(greatest(coalesce(max_rows, 200), 1), 500)
  ) into r;
  return r;
end $$;

-- The function runs as ai_reader, so it can only read what ai_reader may read.
alter function ai_run_sql(text, int) owner to ai_reader;
revoke create on schema public from ai_reader;
revoke all on function ai_run_sql(text, int) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function ai_run_sql(text, int) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on function ai_run_sql(text, int) from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function ai_run_sql(text, int) to service_role; end if;
end $$;

-- JohnsAI 0006: app settings (voice now; more later). Server-only, like every ai_* table.
create table if not exists ai_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table ai_settings enable row level security;

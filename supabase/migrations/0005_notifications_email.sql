-- JohnsAI: notification inbox, push subscriptions and email triage log.

create table if not exists ai_notifications (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'info' check (kind in ('email', 'digest', 'info', 'alert')),
  title text not null,
  summary text not null default '',
  category text,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  data jsonb not null default '{}'::jsonb,       -- e.g. { thread_id, message_id, from, subject }
  source text not null default 'n8n',
  read_at timestamptz,
  conversation_id uuid,                          -- set when opened in chat
  created_at timestamptz not null default now()
);
create index if not exists ai_notifications_unread_idx on ai_notifications(read_at, created_at desc);

create table if not exists ai_push_subscriptions (
  endpoint text primary key,
  keys jsonb not null,
  user_agent text,
  created_at timestamptz not null default now()
);

create table if not exists ai_email_log (
  message_id text primary key,
  thread_id text,
  from_addr text,
  subject text,
  received_at timestamptz,
  category text,
  priority text,
  summary text,
  needs_reply boolean,
  suggested_action text,
  labeled boolean not null default false,
  notified boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ai_email_log_created_idx on ai_email_log(created_at desc);

alter table ai_notifications      enable row level security;
alter table ai_push_subscriptions enable row level security;
alter table ai_email_log          enable row level security;

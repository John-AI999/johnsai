-- JohnsAI 0008: reliable chat. Each reply is a "run" that keeps going on the
-- server if the phone disconnects, can be resumed, and is never started twice
-- for the same message. Errors are recorded with model, request id and stage.

create table if not exists ai_chat_runs (
  id uuid primary key default gen_random_uuid(),           -- the request id shown to John as "Ref"
  conversation_id uuid not null references ai_conversations(id) on delete cascade,
  user_message_id text not null,                           -- idempotency key: one live run per message
  attempt int not null default 1,
  status text not null default 'running' check (status in ('running','done','error','stopped','interrupted')),
  stage text not null default 'starting',                  -- starting, memory, model, tools, saving, learning, done
  provider text,
  model text,
  assistant_message_id text,
  partial_text text,                                       -- saved every few seconds while streaming
  error text,
  error_detail jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists ai_chat_runs_msg_idx on ai_chat_runs(user_message_id, attempt desc);
create index if not exists ai_chat_runs_conv_idx on ai_chat_runs(conversation_id, created_at desc);

alter table ai_conversations add column if not exists active_run_id uuid;

-- Problems the browser saw (lost connection, app switched, etc.)
create table if not exists ai_client_errors (
  id bigserial primary key,
  conversation_id uuid,
  run_id uuid,
  message text not null,
  stage text,
  online boolean,
  visibility text,
  user_agent text,
  created_at timestamptz not null default now()
);

alter table ai_chat_runs    enable row level security;
alter table ai_client_errors enable row level security;

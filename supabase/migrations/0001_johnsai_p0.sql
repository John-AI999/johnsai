-- JohnsAI P0 schema.
-- All tables are prefixed ai_ so they never clash with the existing CRM tables
-- (customers, orders, measurements) in the same Supabase project.
-- RLS is enabled with no policies: only the server (service role key) can read
-- or write these tables. The browser never talks to them directly.

create extension if not exists vector;

-- Conversations and messages -------------------------------------------------
create table if not exists ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_email text not null,
  title text not null default 'New chat',
  model_mode text not null default 'auto',
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists ai_messages (
  id text primary key,                       -- UIMessage id from the AI SDK
  conversation_id uuid not null references ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  parts jsonb not null,                      -- UIMessage parts
  model_used text,
  created_at timestamptz not null default now()
);
create index if not exists ai_messages_conv_idx on ai_messages(conversation_id, created_at);

-- Files and chunks -----------------------------------------------------------
create table if not exists ai_files (
  id uuid primary key default gen_random_uuid(),
  user_email text not null,
  name text not null,
  mime text not null,
  size_bytes bigint not null,
  storage_path text not null,
  status text not null default 'processing' check (status in ('processing','ready','failed')),
  error text,
  extracted_text text,
  sheets jsonb,                              -- spreadsheets: {sheetName: rows[]}
  created_at timestamptz not null default now()
);

create table if not exists ai_file_chunks (
  id bigserial primary key,
  file_id uuid not null references ai_files(id) on delete cascade,
  chunk_index int not null,
  content text not null,
  meta jsonb not null default '{}'::jsonb,   -- page / sheet
  embedding vector(1536) not null
);
create index if not exists ai_file_chunks_file_idx on ai_file_chunks(file_id);

-- Knowledge: profile facts, tailoring rules, decisions, preferences ----------
create table if not exists ai_knowledge_items (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in (
    'business','role','decision','tailoring','operations','people',
    'problem','communication','rule','other')),
  title text not null,
  content text not null,
  quote text,                                -- John's own words, if available
  source text not null default 'manual' check (source in (
    'manual','import_chatgpt','import_claude','import_grok','memory_dump','interview')),
  source_ref text,                           -- conversation title / file name
  source_date date,
  confidence text not null default 'normal' check (confidence in ('normal','unsure')),
  rule jsonb,                                -- machine-checkable rule (order checker)
  status text not null default 'draft' check (status in ('draft','approved','rejected','retired')),
  version int not null default 1,
  approved_at timestamptz,
  embedding vector(1536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_knowledge_status_idx on ai_knowledge_items(status, category);

-- Order checks (read-only on CRM data) --------------------------------------
create table if not exists ai_order_checks (
  id uuid primary key default gen_random_uuid(),
  order_ref text not null,
  result text not null check (result in ('pass','flag','escalate')),
  flags jsonb not null default '[]'::jsonb,
  explanation text,
  mode text not null default 'shadow',
  run_at timestamptz not null default now()
);
create index if not exists ai_order_checks_ref_idx on ai_order_checks(order_ref, run_at desc);

-- Usage and cost -------------------------------------------------------------
create table if not exists ai_usage_log (
  id bigserial primary key,
  provider text not null,
  model text not null,
  feature text not null,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  at timestamptz not null default now()
);

-- RLS on, no policies = server-only access ----------------------------------
alter table ai_conversations   enable row level security;
alter table ai_messages        enable row level security;
alter table ai_files           enable row level security;
alter table ai_file_chunks     enable row level security;
alter table ai_knowledge_items enable row level security;
alter table ai_order_checks    enable row level security;
alter table ai_usage_log       enable row level security;

-- Vector search helpers ------------------------------------------------------
create or replace function ai_match_file_chunks(query_embedding vector(1536), match_count int default 6)
returns table (id bigint, file_id uuid, file_name text, content text, meta jsonb, similarity float)
language sql stable as $$
  select c.id, c.file_id, f.name, c.content, c.meta,
         1 - (c.embedding <=> query_embedding) as similarity
  from ai_file_chunks c join ai_files f on f.id = c.file_id
  where f.status = 'ready'
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

create or replace function ai_match_knowledge(query_embedding vector(1536), match_count int default 8)
returns table (id uuid, category text, title text, content text, quote text, rule jsonb, similarity float)
language sql stable as $$
  select k.id, k.category, k.title, k.content, k.quote, k.rule,
         1 - (k.embedding <=> query_embedding) as similarity
  from ai_knowledge_items k
  where k.status = 'approved' and k.embedding is not null
  order by k.embedding <=> query_embedding
  limit match_count;
$$;

revoke all on function ai_match_file_chunks(vector, int) from anon, authenticated;
revoke all on function ai_match_knowledge(vector, int) from anon, authenticated;

-- Private storage bucket for uploads -----------------------------------------
insert into storage.buckets (id, name, public)
values ('ai-files', 'ai-files', false)
on conflict (id) do nothing;

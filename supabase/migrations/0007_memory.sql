-- JohnsAI 0007: persistent memory and continuous knowledge acquisition.
-- Builds on ai_knowledge_items (one table for everything John has taught),
-- adds sources, supersession (current vs outdated), version history,
-- extraction runs, clarification questions and daily recall tests.

-- 1. Knowledge items: new kinds, sources and links ---------------------------
alter table ai_knowledge_items drop constraint if exists ai_knowledge_items_category_check;
alter table ai_knowledge_items add constraint ai_knowledge_items_category_check check (category in (
  'business','role','decision','tailoring','operations','people','problem','communication','rule','other',
  'technical','preference','principle','instruction','correction','feedback','reasoning'));

alter table ai_knowledge_items drop constraint if exists ai_knowledge_items_source_check;
alter table ai_knowledge_items add constraint ai_knowledge_items_source_check check (source in (
  'manual','import_chatgpt','import_claude','import_grok','memory_dump','interview',
  'conversation','correction','clarification'));

alter table ai_knowledge_items
  add column if not exists importance text not null default 'normal',
  add column if not exists conversation_id uuid references ai_conversations(id) on delete set null,
  add column if not exists message_id text,
  add column if not exists source_at timestamptz,
  add column if not exists supersedes uuid references ai_knowledge_items(id) on delete set null,
  add column if not exists superseded_by uuid references ai_knowledge_items(id) on delete set null,
  add column if not exists valid_to timestamptz,
  add column if not exists conflict_note text,
  add column if not exists fingerprint text,
  add column if not exists use_count int not null default 0,
  add column if not exists last_used_at timestamptz;

alter table ai_knowledge_items drop constraint if exists ai_knowledge_items_importance_check;
alter table ai_knowledge_items add constraint ai_knowledge_items_importance_check check (importance in ('normal','important'));

create index if not exists ai_knowledge_conv_idx on ai_knowledge_items(conversation_id);
create index if not exists ai_knowledge_fp_idx on ai_knowledge_items(fingerprint);
create index if not exists ai_knowledge_supersedes_idx on ai_knowledge_items(supersedes);

-- 2. Version history: every change to an item keeps the previous version --------
create table if not exists ai_knowledge_versions (
  id bigserial primary key,
  item_id uuid not null references ai_knowledge_items(id) on delete cascade,
  version int not null,
  category text not null,
  title text not null,
  content text not null,
  quote text,
  rule jsonb,
  status text not null,
  changed_at timestamptz not null default now()
);
create index if not exists ai_knowledge_versions_item_idx on ai_knowledge_versions(item_id, version desc);

create or replace function ai_knowledge_keep_version() returns trigger language plpgsql as $$
begin
  if (old.title, old.content, coalesce(old.quote,''), coalesce(old.rule::text,''), old.status, old.category)
     is distinct from
     (new.title, new.content, coalesce(new.quote,''), coalesce(new.rule::text,''), new.status, new.category) then
    insert into ai_knowledge_versions(item_id, version, category, title, content, quote, rule, status)
    values (old.id, old.version, old.category, old.title, old.content, old.quote, old.rule, old.status);
  end if;
  return new;
end $$;
drop trigger if exists ai_knowledge_versions_trg on ai_knowledge_items;
create trigger ai_knowledge_versions_trg before update on ai_knowledge_items
  for each row execute function ai_knowledge_keep_version();

-- 3. Conversations: how far the learner has read ----------------------------------
alter table ai_conversations
  add column if not exists learned_upto int not null default 0,
  add column if not exists learned_at timestamptz;

-- 4. Learning runs, clarification questions, recall tests ---------------------------
create table if not exists ai_memory_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('extract','correction','daily')),
  conversation_id uuid references ai_conversations(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  error text
);
create index if not exists ai_memory_runs_idx on ai_memory_runs(kind, started_at desc);

create table if not exists ai_clarifications (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  reason text,
  kind text not null default 'gap' check (kind in ('gap','contradiction','unclear')),
  item_ids uuid[] not null default '{}',
  fingerprint text unique,
  status text not null default 'open' check (status in ('open','answered','dismissed')),
  answer text,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);

create table if not exists ai_memory_tests (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references ai_knowledge_items(id) on delete cascade,
  question text not null,
  expected text not null,
  answer text,
  passed boolean,
  notes text,
  model text,
  run_at timestamptz not null default now()
);
create index if not exists ai_memory_tests_item_idx on ai_memory_tests(item_id, run_at desc);

alter table ai_knowledge_versions enable row level security;
alter table ai_memory_runs       enable row level security;
alter table ai_clarifications    enable row level security;
alter table ai_memory_tests      enable row level security;

-- 5. Search: current approved knowledge with its source; similar items for dedupe --
drop function if exists ai_match_knowledge(vector, int);
create or replace function ai_match_knowledge(query_embedding vector(1536), match_count int default 8)
returns table (id uuid, category text, title text, content text, quote text, rule jsonb,
               source text, source_ref text, source_at timestamptz, conversation_id uuid,
               version int, approved_at timestamptz, supersedes uuid, importance text, similarity float)
language sql stable as $$
  select k.id, k.category, k.title, k.content, k.quote, k.rule,
         k.source, k.source_ref, coalesce(k.source_at, k.source_date::timestamptz, k.created_at), k.conversation_id,
         k.version, k.approved_at, k.supersedes, k.importance,
         1 - (k.embedding <=> query_embedding) as similarity
  from ai_knowledge_items k
  where k.status = 'approved' and k.embedding is not null
  order by k.embedding <=> query_embedding
  limit match_count;
$$;

-- Drafts and retired items too: used to spot duplicates, updates and contradictions.
create or replace function ai_similar_knowledge(query_embedding vector(1536), match_count int default 5)
returns table (id uuid, category text, title text, content text, status text, importance text, similarity float)
language sql stable as $$
  select k.id, k.category, k.title, k.content, k.status, k.importance,
         1 - (k.embedding <=> query_embedding) as similarity
  from ai_knowledge_items k
  where k.status in ('draft','approved') and k.embedding is not null
  order by k.embedding <=> query_embedding
  limit match_count;
$$;

-- Outdated (retired) knowledge, for "what did I say before?" questions.
create or replace function ai_match_retired_knowledge(query_embedding vector(1536), match_count int default 5)
returns table (id uuid, title text, content text, superseded_by uuid, valid_to timestamptz, similarity float)
language sql stable as $$
  select k.id, k.title, k.content, k.superseded_by, k.valid_to,
         1 - (k.embedding <=> query_embedding) as similarity
  from ai_knowledge_items k
  where k.status = 'retired' and k.embedding is not null
  order by k.embedding <=> query_embedding
  limit match_count;
$$;

revoke all on function ai_match_knowledge(vector, int) from anon, authenticated;
revoke all on function ai_similar_knowledge(vector, int) from anon, authenticated;
revoke all on function ai_match_retired_knowledge(vector, int) from anon, authenticated;

-- Count how often an item is used in answers.
create or replace function ai_touch_knowledge(ids uuid[]) returns void language sql as $$
  update ai_knowledge_items set use_count = use_count + 1, last_used_at = now() where id = any(ids);
$$;
revoke all on function ai_touch_knowledge(uuid[]) from anon, authenticated;

-- Messages keep their metadata (model, memory used) so sources survive a reload.
alter table ai_messages add column if not exists meta jsonb;

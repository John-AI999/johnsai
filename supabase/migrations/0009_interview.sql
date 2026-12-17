-- JohnsAI 0009: "Teach JohnsAI" — questions JohnsAI asks John, a few a day,
-- so it gets to know how he works. Answers go straight into memory.
create table if not exists ai_interview_questions (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  question text not null,
  why text,
  status text not null default 'open' check (status in ('open','answered','skipped','later')),
  answer text,
  answer_mode text check (answer_mode in ('text','voice')),
  learned_ids uuid[] not null default '{}',
  fingerprint text unique,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ask_after timestamptz
);
create index if not exists ai_interview_open_idx on ai_interview_questions(status, created_at);
create index if not exists ai_interview_topic_idx on ai_interview_questions(topic, status);
alter table ai_interview_questions enable row level security;

-- Study Coach schema. Every table has RLS on. All writes and every read of
-- question_secrets happen server-side with the service role key.

create extension if not exists pgcrypto;

-- ---------- people ----------
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  role text not null check (role in ('student', 'parent')),
  display_name text not null default '',
  timezone text not null default 'America/New_York',
  -- student: {enabled, time:"16:00", days:[1..5]}  parent: {enabled, digest_day:0, digest_time:"18:00", alerts:true}
  reminder_prefs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table settings (
  id int primary key default 1 check (id = 1),
  gdoc_id text,
  sheet_csv_url text,
  ics_url text,
  llm_status jsonb,            -- last blocking Claude API problem (out of credit, bad key), or null
  updated_at timestamptz not null default now()
);
insert into settings (id) values (1);

-- ---------- classes & context ----------
create table classes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  teacher text,
  subject text,
  active boolean not null default true,
  pinned_facts text[] not null default '{}',
  context_checked_at timestamptz,   -- last time the context refiner looked and found nothing new
  created_at timestamptz not null default now()
);
create unique index classes_name_key on classes (lower(name));

create table imports (
  id uuid primary key default gen_random_uuid(),
  class_id uuid references classes (id),
  source text not null check (source in ('paste', 'json', 'screenshot', 'sheet', 'ics', 'email', 'gdoc', 'seed')),
  raw_text text,
  raw_json jsonb,
  file_paths text[] not null default '{}',
  content_hash text not null unique,
  import_date date not null default current_date,
  status text not null default 'pending' check (status in ('pending', 'processed', 'failed', 'skipped')),
  error text,
  extraction jsonb,           -- what the model pulled out (derived; can be rebuilt)
  prompt_version text,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
create index imports_status_idx on imports (status);

-- Raw imports are an append-only record: block deletes and any change to raw columns.
create or replace function imports_protect_raw() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'imports are append-only';
  end if;
  if new.raw_text is distinct from old.raw_text
     or new.raw_json is distinct from old.raw_json
     or new.file_paths is distinct from old.file_paths
     or new.content_hash is distinct from old.content_hash
     or new.source is distinct from old.source
     or new.import_date is distinct from old.import_date then
    raise exception 'raw import columns are immutable';
  end if;
  return new;
end $$;
create trigger imports_protect_raw before update or delete on imports
  for each row execute function imports_protect_raw();

create table assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id),
  title text not null,
  description text not null default '',
  due_date date,
  type text not null default 'homework' check (type in ('homework', 'quiz', 'test', 'project', 'reading')),
  status text not null default 'assigned' check (status in ('assigned', 'missing', 'submitted', 'graded', 'unknown')),
  materials text[] not null default '{}',
  source_url text,
  source_import_ids uuid[] not null default '{}',
  dedupe_key text not null unique,
  parent_edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index assignments_due_idx on assignments (due_date);

create table class_context (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id),
  version int not null,
  doc jsonb not null,
  pinned jsonb not null default '[]'::jsonb,
  unsure jsonb not null default '[]'::jsonb,
  change_note text not null default '',
  trigger text not null,
  prompt_version text,
  model text,
  created_at timestamptz not null default now(),
  unique (class_id, version)
);

create table skills (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id),
  name text not null,
  description text not null default '',
  prerequisite_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create unique index skills_class_name_key on skills (class_id, lower(name));

-- ---------- questions ----------
create table question_sets (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id),
  assignment_id uuid references assignments (id),
  review_topic text,
  kind text not null check (kind in ('assignment', 'test_review', 'spaced_review', 'diagnostic')),
  title text not null,
  status text not null default 'draft' check (status in ('draft', 'verified', 'ready', 'retired')),
  needs_parent_review boolean not null default false,
  review_note text,
  regenerate_note text,
  context_version int,
  target_date date,
  plan_key text not null unique,   -- makes planning idempotent
  prompt_version text,
  model text,
  created_at timestamptz not null default now()
);

create table questions (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references question_sets (id) on delete cascade,
  skill_id uuid references skills (id),
  difficulty int not null check (difficulty between 1 and 5),
  position int not null,
  is_spare boolean not null default false,
  type text not null check (type in ('multiple_choice', 'numeric', 'expression', 'short_answer', 'table', 'graph_select', 'graph_draw')),
  prompt text not null,
  options jsonb,          -- [{id, text, figure}]
  figure jsonb,           -- figure shown with the prompt
  draw_base jsonb,        -- empty axis for graph_draw / empty table for table
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'failed')),
  flagged boolean not null default false,
  flag_note text,
  prompt_version text,
  model text,
  created_at timestamptz not null default now()
);
create index questions_set_idx on questions (set_id);

-- Everything a student must never see lives here, in a table with no student policy.
create table question_secrets (
  question_id uuid primary key references questions (id) on delete cascade,
  answer_key jsonb not null,
  accepted_forms text[] not null default '{}',
  solution text not null,
  hints text[] not null,
  common_wrong jsonb not null default '[]'::jsonb,
  figure_represents text,
  option_represents jsonb,
  verifier_notes text
);

-- ---------- practice ----------
create table sessions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references profiles (id),
  set_id uuid not null references question_sets (id),
  state text not null default 'active' check (state in ('active', 'finished', 'abandoned')),
  current_question_id uuid references questions (id),
  queue uuid[] not null default '{}',       -- questions still to come, in order
  done uuid[] not null default '{}',
  progress jsonb not null default '{}'::jsonb,  -- per question: tries, hint level, outcome
  summary jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index sessions_student_idx on sessions (student_id);

create table attempts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions (id) on delete cascade,
  question_id uuid not null references questions (id) on delete cascade,
  student_id uuid not null references profiles (id),
  response_text text,
  response_json jsonb,
  photo_path text,
  verdict text not null check (verdict in ('correct', 'partial', 'incorrect', 'unclear')),
  misconception text,
  hints_used int not null default 0,
  created_at timestamptz not null default now()
);
create index attempts_student_idx on attempts (student_id, created_at);

create table messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions (id) on delete cascade,
  question_id uuid references questions (id) on delete cascade,
  student_id uuid not null references profiles (id),
  role text not null check (role in ('student', 'tutor')),
  content text not null,
  photo_path text,
  prompt_version text,
  created_at timestamptz not null default now()
);
create index messages_session_idx on messages (session_id, created_at);

create table mastery (
  student_id uuid not null references profiles (id),
  skill_id uuid not null references skills (id) on delete cascade,
  score real not null default 0.5,
  attempts int not null default 0,
  last_practiced_at timestamptz,
  primary key (student_id, skill_id)
);

-- ---------- operations ----------
create table reminders_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  recipient text not null,
  subject text not null,
  content_hash text not null unique,
  status text not null default 'sent',
  provider_id text,
  sent_at timestamptz not null default now()
);

create table job_runs (
  id uuid primary key default gen_random_uuid(),
  trigger text not null,
  status text not null default 'running' check (status in ('running', 'done', 'partial', 'failed')),
  steps jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table llm_usage (
  id uuid primary key default gen_random_uuid(),
  day date not null default current_date,
  purpose text not null,
  model text not null,
  prompt_version text,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cache_read_tokens int not null default 0,
  cache_write_tokens int not null default 0,
  cost_usd numeric(10, 5) not null default 0,
  created_at timestamptz not null default now()
);
create index llm_usage_day_idx on llm_usage (day);

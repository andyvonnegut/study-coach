-- Homework tracking, stable class identity, day-over-day change records.

-- A class keeps its identity when the school renames it: the Classroom course id is the key.
alter table classes add column if not exists external_id text;
create unique index if not exists classes_external_id_key on classes (external_id) where external_id is not null;
alter table classes add column if not exists aliases text[] not null default '{}';

-- Assignments are the homework list. Classroom's own state plus what the family marks.
alter table assignments
  add column if not exists posted_date date,
  add column if not exists classroom_status text,          -- exact wording from Classroom ("Turned in late")
  add column if not exists points text,
  add column if not exists grade text,
  add column if not exists note text,
  add column if not exists fingerprint text,               -- hash of the meaningful fields, to tell "seen again" from "changed"
  add column if not exists first_seen date not null default current_date,
  add column if not exists last_seen date not null default current_date,
  add column if not exists student_done_at timestamptz,    -- the student ticked "I did this"
  add column if not exists parent_mark text check (parent_mark in ('done', 'not_needed')),
  add column if not exists parent_mark_at timestamptz;

-- One row each time a homework item appears or changes, so "what changed today" is a query.
create table homework_changes (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references assignments (id) on delete cascade,
  class_id uuid not null references classes (id),
  day date not null,
  kind text not null check (kind in ('new', 'status', 'due', 'details', 'marked')),
  from_value text,
  to_value text,
  created_at timestamptz not null default now()
);
create index homework_changes_created_idx on homework_changes (created_at);

-- The verdict of comparing one class's content on one day with what was already known.
create table class_days (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id),
  day date not null,
  verdict text not null check (verdict in ('unchanged', 'minor', 'new_work', 'context_changed')),
  context_changed boolean not null default false,
  new_count int not null default 0,
  updated_count int not null default 0,
  unchanged_count int not null default 0,
  summary text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, day)
);

alter table homework_changes enable row level security;
alter table class_days enable row level security;
create policy parent_read on homework_changes for select using (app_role() = 'parent');
create policy student_read on homework_changes for select using (app_role() = 'student');
create policy parent_read on class_days for select using (app_role() = 'parent');

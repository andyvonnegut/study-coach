-- Classroom read by a scripted collector: one snapshot format in, and from it the
-- classwork record, the homework list and "what is new".

-- What kind of thing an item is for a family: work to hand in, a test, lesson
-- notes, a practice game, or a class resource. Set by rule; a parent can lock it.
alter table classwork
  add column if not exists category text not null default 'assignment' check (category in ('assignment', 'assessment', 'lesson', 'practice', 'resource')),
  add column if not exists category_locked boolean not null default false,
  add column if not exists optional boolean not null default false,
  add column if not exists points text,
  add column if not exists removed_at timestamptz,          -- the teacher took it off the page
  add column if not exists source_updated_at timestamptz;   -- Classroom's own "last changed", when the collector knows it

-- One row each time a classwork item appears or changes, so "new in Classroom" is a query.
create table classwork_changes (
  id uuid primary key default gen_random_uuid(),
  classwork_id uuid not null references classwork (id) on delete cascade,
  class_id uuid not null references classes (id),
  day date not null,
  kind text not null check (kind in ('new', 'status', 'grade', 'due', 'edited', 'attachments', 'removed')),
  from_value text,
  to_value text,
  created_at timestamptz not null default now()
);
create index classwork_changes_created_idx on classwork_changes (created_at);

-- Every time a collector reports in, whether it read Classroom or failed to.
create table classroom_runs (
  id uuid primary key default gen_random_uuid(),
  collector text not null,
  taken_at timestamptz,
  received_at timestamptz not null default now(),
  ok boolean not null,
  courses int not null default 0,
  items int not null default 0,
  created int not null default 0,
  updated int not null default 0,
  problems jsonb not null default '[]'::jsonb,
  error text
);
create index classroom_runs_received_idx on classroom_runs (received_at);

-- A homework row that came from a classwork item points back at it.
alter table assignments add column if not exists classwork_id uuid references classwork (id) on delete set null;
create index if not exists assignments_classwork_idx on assignments (classwork_id);

alter table imports drop constraint if exists imports_source_check;
alter table imports add constraint imports_source_check check (source in ('paste', 'json', 'screenshot', 'sheet', 'ics', 'email', 'gdoc', 'seed', 'classroom'));

-- Classwork changes after this moment show as "New" to this person.
alter table profiles add column if not exists classwork_seen_at timestamptz;

alter table classwork_changes enable row level security;
alter table classroom_runs enable row level security;
create policy parent_read on classwork_changes for select using (app_role() = 'parent');
create policy student_read on classwork_changes for select using (app_role() = 'student');
create policy parent_read on classroom_runs for select using (app_role() = 'parent');

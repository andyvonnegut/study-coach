-- The Classwork tab of each Classroom course: every item the teacher has posted,
-- under its topic, in page order. A record of the whole course so far, where
-- `assignments` is only the homework that needs tracking.

create table classwork (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references classes (id),
  external_id text not null,                 -- Classroom's id for the item
  kind text not null default 'assignment' check (kind in ('assignment', 'quiz', 'question', 'material')),
  topic text,                                -- heading it sits under; null for "No topic"
  position int not null default 0,           -- order on the Classwork tab, top first
  title text not null,
  description text not null default '',
  posted_date date,
  edited_date date,
  due_date date,
  classroom_status text,                     -- exact wording from Classroom ("Turned in", "Missing")
  grade text,
  materials jsonb not null default '[]'::jsonb,   -- what the teacher attached: [{title, kind, url}]
  submitted jsonb not null default '[]'::jsonb,   -- what the student attached under "Your work"
  source_url text,
  first_seen date not null default current_date,
  last_seen date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, external_id)
);
create index classwork_class_idx on classwork (class_id, position);

alter table classwork enable row level security;
create policy parent_read on classwork for select using (app_role() = 'parent');
create policy student_read on classwork for select using (app_role() = 'student');

-- Copies of the files attached to classwork (PDFs, docs, pictures of notes), kept in
-- the private uploads bucket so they can be opened without the school login.
create table classwork_files (
  id uuid primary key default gen_random_uuid(),
  classwork_id uuid not null references classwork (id) on delete cascade,
  url text not null,                         -- the attachment's link, as in classwork.materials / submitted
  title text not null,
  storage_path text not null,
  content_type text,
  bytes bigint,
  fetched_at timestamptz not null default now(),
  unique (classwork_id, url)
);

alter table classwork_files enable row level security;
create policy parent_read on classwork_files for select using (app_role() = 'parent');

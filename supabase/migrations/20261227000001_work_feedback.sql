-- Feedback on the student's own work, before the teacher grades it.

-- A stored copy of one of the student's documents goes out of date when they
-- keep working on it. The collector reports when each was last changed.
alter table public.classwork_files
  add column if not exists source_modified_at timestamptz, -- the document's "last changed" when this copy was taken
  add column if not exists latest_modified_at timestamptz, -- the document's "last changed" at the latest reading
  add column if not exists evaluated_at timestamptz,       -- when feedback was written from this copy; null: not yet
  add column if not exists evaluating_since timestamptz;   -- set while it is being read, so two runs do not read it at once

create table if not exists public.work_feedback (
  id uuid primary key default gen_random_uuid(),
  classwork_id uuid not null references public.classwork(id) on delete cascade,
  -- 'file': a document attached in Classroom. 'sheet': answers typed in this app.
  source text not null default 'file' check (source in ('file', 'sheet')),
  -- which version of the work was read (the document's "last changed", or a hash of the answers)
  version text,
  state text not null check (state in ('blank', 'partial', 'complete')),
  level text check (level in ('at_level', 'close', 'not_yet')),
  grade_level smallint,
  feedback jsonb not null default '{}'::jsonb,
  files jsonb not null default '[]'::jsonb,
  model text,
  prompt_version text,
  created_at timestamptz not null default now()
);
create index if not exists work_feedback_item on public.work_feedback (classwork_id, created_at desc);

alter table public.work_feedback enable row level security;
drop policy if exists parent_read on public.work_feedback;
drop policy if exists student_read on public.work_feedback;
create policy parent_read on public.work_feedback for select using (app_role() = 'parent');
create policy student_read on public.work_feedback for select using (app_role() = 'student');

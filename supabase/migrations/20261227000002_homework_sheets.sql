-- Homework done inside Study Coach: the questions from a Google Doc the student
-- was given, the student's draft answers, and the checks made on them.

create table if not exists public.homework_sheets (
  id uuid primary key default gen_random_uuid(),
  classwork_id uuid not null references public.classwork(id) on delete cascade,
  file_id uuid references public.classwork_files(id) on delete set null,
  -- the student's own copy of the document, where the finished answers go
  doc_url text not null,
  status text not null check (status in ('ready', 'unsuitable')),
  title text not null default '',
  instructions text not null default '',
  passage text not null default '',
  -- why it cannot be done here (drawing, a table to fill, nothing to answer)
  reason text,
  model text,
  prompt_version text,
  created_at timestamptz not null default now(),
  unique (classwork_id, doc_url)
);

create table if not exists public.homework_questions (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.homework_sheets(id) on delete cascade,
  position int not null,
  label text not null default '',
  prompt text not null,
  kind text not null check (kind in ('short_answer', 'paragraph', 'multiple_choice', 'fill_in', 'other')),
  options jsonb not null default '[]'::jsonb,
  -- needs the document itself: a drawing, a table, a diagram to label
  in_doc_only boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists homework_questions_sheet on public.homework_questions (sheet_id, position);

create table if not exists public.homework_answers (
  question_id uuid not null references public.homework_questions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  text text not null default '',
  -- how many times this answer has been checked
  checks int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (question_id, student_id)
);

alter table public.work_feedback
  add column if not exists sheet_id uuid references public.homework_sheets(id) on delete cascade,
  add column if not exists question_id uuid references public.homework_questions(id) on delete cascade;
create index if not exists work_feedback_sheet on public.work_feedback (sheet_id, created_at desc);

alter table public.homework_sheets enable row level security;
alter table public.homework_questions enable row level security;
alter table public.homework_answers enable row level security;
drop policy if exists parent_read on public.homework_sheets;
drop policy if exists student_read on public.homework_sheets;
drop policy if exists parent_read on public.homework_questions;
drop policy if exists student_read on public.homework_questions;
drop policy if exists parent_read on public.homework_answers;
drop policy if exists student_read on public.homework_answers;
create policy parent_read on public.homework_sheets for select using (app_role() = 'parent');
create policy student_read on public.homework_sheets for select using (app_role() = 'student');
create policy parent_read on public.homework_questions for select using (app_role() = 'parent');
create policy student_read on public.homework_questions for select using (app_role() = 'student');
create policy parent_read on public.homework_answers for select using (app_role() = 'parent');
create policy student_read on public.homework_answers for select using (student_id = auth.uid());

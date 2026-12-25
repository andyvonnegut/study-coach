-- Practice made from lessons: a set from one lesson, a review that combines
-- several lessons of one class, and a set planned for each new lesson.

alter table public.question_sets drop constraint if exists question_sets_kind_check;
alter table public.question_sets add constraint question_sets_kind_check
  check (kind in ('assignment', 'test_review', 'spaced_review', 'diagnostic', 'lesson', 'mixed'));

alter table public.question_sets
  -- the student who asked for it; null when the pipeline planned it
  add column if not exists requested_by uuid references public.profiles(id) on delete set null,
  add column if not exists requested_at timestamptz,
  -- someone is writing or checking this set right now (a run that died leaves it; it expires)
  add column if not exists building_since timestamptz,
  -- {size, parts, est_usd, written, attempts, error}: how a lesson set is put together
  add column if not exists build jsonb;

-- Which lessons a set was made from.
create table if not exists public.question_set_lessons (
  set_id uuid not null references public.question_sets(id) on delete cascade,
  classwork_id uuid not null references public.classwork(id) on delete cascade,
  primary key (set_id, classwork_id)
);
create index if not exists question_set_lessons_lesson on public.question_set_lessons (classwork_id);

-- A long review is written in parts; a part is recorded here once its questions are stored.
create table if not exists public.question_set_parts (
  set_id uuid not null references public.question_sets(id) on delete cascade,
  part smallint not null,
  questions int not null default 0,
  created_at timestamptz not null default now(),
  primary key (set_id, part)
);

-- What one lesson taught, read once from its files, for reviews that cover many lessons.
create table if not exists public.lesson_outlines (
  classwork_id uuid primary key references public.classwork(id) on delete cascade,
  outline jsonb not null,
  -- the stored copies it was read from, so a changed lesson is read again
  files jsonb not null default '[]'::jsonb,
  model text,
  prompt_version text,
  created_at timestamptz not null default now()
);

-- What each set cost to write and check.
alter table public.llm_usage add column if not exists set_id uuid references public.question_sets(id) on delete set null;
create index if not exists llm_usage_set on public.llm_usage (set_id) where set_id is not null;

alter table public.settings
  -- what the student may spend in one day on practice he asks for
  add column if not exists asked_sets_daily_usd numeric(6, 2) not null default 4 check (asked_sets_daily_usd >= 0 and asked_sets_daily_usd <= 100),
  -- lessons first read on or after this day get a practice set without being asked
  add column if not exists lesson_sets_from date not null default date '2026-12-25';

alter table public.question_set_lessons enable row level security;
alter table public.question_set_parts enable row level security;
alter table public.lesson_outlines enable row level security;
drop policy if exists parent_read on public.question_set_lessons;
drop policy if exists student_read on public.question_set_lessons;
drop policy if exists parent_read on public.question_set_parts;
drop policy if exists parent_read on public.lesson_outlines;
drop policy if exists student_read on public.lesson_outlines;
create policy parent_read on public.question_set_lessons for select using (app_role() = 'parent');
create policy student_read on public.question_set_lessons for select using (app_role() = 'student');
create policy parent_read on public.question_set_parts for select using (app_role() = 'parent');
create policy parent_read on public.lesson_outlines for select using (app_role() = 'parent');
create policy student_read on public.lesson_outlines for select using (app_role() = 'student');

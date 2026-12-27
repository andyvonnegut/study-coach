-- Practice a parent assigns from the Curriculum page. The set itself is made
-- and answered like any other; this records that it was asked for and by when.
-- Whether it is done is worked out from the student's finished sessions, so
-- nothing here is ever marked by hand.
create table if not exists public.practice_assignments (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.question_sets(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  due_date date not null,
  created_at timestamptz not null default now()
);
create index if not exists practice_assignments_student on public.practice_assignments (student_id);
create index if not exists practice_assignments_set on public.practice_assignments (set_id);

alter table public.practice_assignments enable row level security;
drop policy if exists parent_read on public.practice_assignments;
drop policy if exists student_read on public.practice_assignments;
create policy parent_read on public.practice_assignments for select using (app_role() = 'parent');
create policy student_read on public.practice_assignments for select using (student_id = auth.uid());

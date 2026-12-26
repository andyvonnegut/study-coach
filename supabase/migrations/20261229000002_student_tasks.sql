-- Personal tasks and overrides for suggested steps. Neither changes teacher deadlines.
create table if not exists public.student_tasks (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 180),
  class_id uuid references public.classes(id) on delete set null,
  due_date date,
  completed boolean not null default false,
  assignment_id uuid references public.assignments(id) on delete cascade,
  step_key text,
  created_at timestamptz not null default now(),
  check ((assignment_id is null and step_key is null) or
         (assignment_id is not null and step_key is not null and due_date is not null)),
  unique (student_id, assignment_id, step_key)
);
alter table public.student_tasks enable row level security;
drop policy if exists student_read on public.student_tasks;
create policy student_read on public.student_tasks for select
  using (student_id = auth.uid() and app_role() = 'student');
-- No client write policies. Mutations run only through authenticated student actions.

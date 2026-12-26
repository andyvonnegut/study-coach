-- Remove the app table without discarding tasks saved before the update.
-- Fresh installations do not need an archive.
do $$
begin
  if to_regclass('public.student_tasks') is null then
    return;
  end if;

  lock table public.student_tasks in access exclusive mode;
  if exists (select 1 from public.student_tasks) then
    create schema student_tasks_archive;
    revoke all on schema student_tasks_archive from public, anon, authenticated;
    create table student_tasks_archive.tasks as table public.student_tasks;
    alter table student_tasks_archive.tasks enable row level security;
  end if;
  drop table public.student_tasks;
end $$;

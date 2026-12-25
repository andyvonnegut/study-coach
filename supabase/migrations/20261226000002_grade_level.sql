-- The student's school grade (1 to 12). Feedback on their own work is judged against it.
alter table public.profiles add column if not exists grade_level smallint check (grade_level between 1 and 12);

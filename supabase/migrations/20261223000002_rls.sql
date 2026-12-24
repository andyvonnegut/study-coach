-- Row Level Security. The app server uses the service role (which bypasses RLS)
-- only after checking the signed-in user's role. These policies are the second
-- wall: even with the public anon key and a valid student login, a browser can
-- read only what is listed here.

create or replace function app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid()
$$;

alter table profiles enable row level security;
alter table settings enable row level security;
alter table classes enable row level security;
alter table imports enable row level security;
alter table assignments enable row level security;
alter table class_context enable row level security;
alter table skills enable row level security;
alter table question_sets enable row level security;
alter table questions enable row level security;
alter table question_secrets enable row level security;
alter table sessions enable row level security;
alter table attempts enable row level security;
alter table messages enable row level security;
alter table mastery enable row level security;
alter table reminders_log enable row level security;
alter table job_runs enable row level security;
alter table llm_usage enable row level security;

-- Parent: read everything.
create policy parent_read on profiles for select using (app_role() = 'parent');
create policy parent_read on settings for select using (app_role() = 'parent');
create policy parent_read on classes for select using (app_role() = 'parent');
create policy parent_read on imports for select using (app_role() = 'parent');
create policy parent_read on assignments for select using (app_role() = 'parent');
create policy parent_read on class_context for select using (app_role() = 'parent');
create policy parent_read on skills for select using (app_role() = 'parent');
create policy parent_read on question_sets for select using (app_role() = 'parent');
create policy parent_read on questions for select using (app_role() = 'parent');
create policy parent_read on question_secrets for select using (app_role() = 'parent');
create policy parent_read on sessions for select using (app_role() = 'parent');
create policy parent_read on attempts for select using (app_role() = 'parent');
create policy parent_read on messages for select using (app_role() = 'parent');
create policy parent_read on mastery for select using (app_role() = 'parent');
create policy parent_read on reminders_log for select using (app_role() = 'parent');
create policy parent_read on job_runs for select using (app_role() = 'parent');
create policy parent_read on llm_usage for select using (app_role() = 'parent');

-- Student: own rows, plus the class material needed to practice.
-- Deliberately NO student policy on: question_secrets, imports, class_context,
-- settings, reminders_log, job_runs, llm_usage.
create policy self_read on profiles for select using (id = auth.uid());
create policy student_read on classes for select using (app_role() = 'student');
create policy student_read on assignments for select using (app_role() = 'student');
create policy student_read on skills for select using (app_role() = 'student');
create policy student_read on question_sets for select
  using (app_role() = 'student' and status = 'ready');
create policy student_read on questions for select
  using (
    app_role() = 'student'
    and verification_status = 'verified'
    and exists (select 1 from question_sets s where s.id = set_id and s.status = 'ready')
  );
create policy student_read on sessions for select using (student_id = auth.uid());
create policy student_read on attempts for select using (student_id = auth.uid());
create policy student_read on messages for select using (student_id = auth.uid());
create policy student_read on mastery for select using (student_id = auth.uid());

-- No insert/update/delete policies anywhere: browsers cannot write directly.

-- Private bucket for photos of the student's work and uploaded screenshots/PDFs.
insert into storage.buckets (id, name, public)
values ('uploads', 'uploads', false)
on conflict (id) do nothing;
-- No storage.objects policies: files are written and signed server-side only.

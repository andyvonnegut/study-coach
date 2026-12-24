-- One row per question per session: the durable record of how he worked on it.
-- `taught` says whether he used "Teach me"; `teach_example` is exactly what it showed him
-- (Markdown with LaTeX: problem, steps {ask, work, why}, takeaway).
create table question_work (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions (id) on delete cascade,
  question_id uuid not null references questions (id) on delete cascade,
  student_id uuid not null references profiles (id),
  taught boolean not null default false,
  teach_example jsonb,
  teach_prompt_version text,
  taught_at timestamptz,
  created_at timestamptz not null default now(),
  unique (session_id, question_id)
);
create index question_work_student_idx on question_work (student_id, created_at);

-- Messages now cover two conversations: the main tutor chat and the chat inside "Teach me".
-- `meta` holds what is needed to replay a turn later (model, steps opened, and so on).
alter table messages add column if not exists channel text not null default 'tutor' check (channel in ('tutor', 'teach'));
alter table messages add column if not exists meta jsonb;

alter table question_work enable row level security;
create policy parent_read on question_work for select using (app_role() = 'parent');
create policy student_read on question_work for select using (student_id = auth.uid());

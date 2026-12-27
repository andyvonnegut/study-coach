-- What each Classroom post was about, for the parent's Curriculum page: the
-- chapter and section it belongs to and a line or two on what the class did.
-- Written once per post from its words and the teacher's files, and again when
-- either changes.
create table if not exists public.curriculum_notes (
  classwork_id uuid primary key references public.classwork(id) on delete cascade,
  -- the post's wording and the stored copies it was read from
  fingerprint text not null,
  -- the unit as the teacher numbers and names it; null for class business
  chapter text,
  section text not null,
  summary text not null,
  activity text not null check (activity in ('notes', 'classwork', 'practice', 'review', 'assignment', 'assessment', 'project', 'reading', 'notice')),
  files_read integer not null default 0,
  model text,
  prompt_version text,
  created_at timestamptz not null default now()
);

alter table public.curriculum_notes enable row level security;
drop policy if exists parent_read on public.curriculum_notes;
create policy parent_read on public.curriculum_notes for select using (app_role() = 'parent');

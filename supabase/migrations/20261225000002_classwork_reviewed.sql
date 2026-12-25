-- When the class-notes review last looked at a stored attachment (board notes,
-- study guides, worksheets). Each copy is shown to the model once.
alter table public.classwork_files add column if not exists reviewed_at timestamptz;
create index if not exists classwork_files_unreviewed_idx on public.classwork_files (classwork_id) where reviewed_at is null;

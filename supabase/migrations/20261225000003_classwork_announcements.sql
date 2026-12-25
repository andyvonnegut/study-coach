-- A teacher's announcements on the Stream tab (the day's homework, photos of
-- finished notes, the weekly agenda) are kept beside the Classwork items.
alter table public.classwork drop constraint if exists classwork_kind_check;
alter table public.classwork add constraint classwork_kind_check check (kind in ('assignment', 'quiz', 'question', 'material', 'announcement'));

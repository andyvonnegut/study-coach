-- The gradebook entry a homework row is linked to, with its score at the latest reading:
-- {course, title, due, score, taken_at}. Null while the row is not linked.
alter table public.assignments add column if not exists gradebook jsonb;

-- What Classroom knows about the hand-in itself: when it happened, and the
-- answer typed into a question the teacher asked on the Classwork page.
alter table public.classwork add column if not exists turned_in_at timestamptz;
alter table public.classwork add column if not exists answer text;

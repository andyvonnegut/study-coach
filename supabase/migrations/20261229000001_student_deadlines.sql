-- School-local time, in the same zone as the collector's due_date.
alter table public.classwork add column if not exists due_time text
  check (due_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

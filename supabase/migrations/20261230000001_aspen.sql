-- One complete gradebook per student. Failed reads only add a run.
create table public.aspen_gradebooks (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  taken_at timestamptz not null,
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0)
);
create table public.aspen_runs (
  student_id uuid not null references public.profiles(id) on delete cascade,
  taken_at timestamptz not null,
  failure text check (failure in ('signed_out', 'incomplete')),
  primary key (student_id, taken_at)
);

-- All reads go through the student page and all writes through the collector endpoint.
alter table public.aspen_gradebooks enable row level security;
alter table public.aspen_runs enable row level security;
revoke all on public.aspen_gradebooks, public.aspen_runs from anon, authenticated;
grant select, insert, update on public.aspen_gradebooks, public.aspen_runs to service_role;

-- Replace the entire snapshot atomically, even when a score is corrected or withdrawn.
create function public.record_aspen_run(p_student uuid, p_taken timestamptz, p_items jsonb, p_failure text)
returns void language plpgsql set search_path = '' as $$
begin
  insert into public.aspen_runs (student_id, taken_at, failure)
    values (p_student, p_taken, p_failure) on conflict do nothing;
  if found and p_failure is null then
    insert into public.aspen_gradebooks as b (student_id, taken_at, items)
      values (p_student, p_taken, p_items)
      on conflict (student_id) do update set taken_at = excluded.taken_at, items = excluded.items
      where b.taken_at < excluded.taken_at;
  end if;
end;
$$;
revoke execute on function public.record_aspen_run(uuid, timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_aspen_run(uuid, timestamptz, jsonb, text) to service_role;

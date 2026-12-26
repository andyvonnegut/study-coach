-- Raw Classroom posts and files stay intact. One interpretation can cite many posts and vice versa.
alter table public.classes add column schoolwork_revision bigint not null default 0;
alter table public.assignments add column schoolwork jsonb;
create table public.schoolwork_items (
 id uuid primary key, class_id uuid not null references public.classes(id),
 assignment_id uuid unique references public.assignments(id) on delete set null,
 doc jsonb not null, state text not null check(state in ('active','review','dismissed','cancelled','merged')),
 locked boolean not null default false, updated_at timestamptz not null default now()
);
create index schoolwork_class on public.schoolwork_items(class_id,state);
create table public.schoolwork_extractions (
 id uuid primary key default gen_random_uuid(), classwork_id uuid not null references public.classwork(id) on delete cascade,
 file_id uuid references public.classwork_files(id) on delete cascade,
 fingerprint text not null unique, prompt_version text not null, historical boolean not null,
 claim uuid, claimed_at timestamptz, attempts integer not null default 0,
 result jsonb, applied_at timestamptz, failure text, created_at timestamptz not null default now()
);
create index schoolwork_pending on public.schoolwork_extractions(classwork_id,applied_at);
create table public.schoolwork_sources (
 extraction_id uuid references public.schoolwork_extractions(id) on delete cascade, position integer,
 item_id uuid not null references public.schoolwork_items(id), evidence jsonb not null,
 primary key(extraction_id,position)
);
create index schoolwork_source_item on public.schoolwork_sources(item_id);
create table public.schoolwork_relations (
 item_id uuid references public.schoolwork_items(id), related_id uuid references public.schoolwork_items(id),
 primary key(item_id,related_id), check(item_id <> related_id)
);
create table public.schoolwork_history (
 id bigint generated always as identity primary key, item_id uuid not null references public.schoolwork_items(id),
 before_doc jsonb, after_doc jsonb not null, reason text not null, created_at timestamptz not null default now()
);
create index schoolwork_history_item on public.schoolwork_history(item_id,created_at);
do $$ declare t text; begin
 foreach t in array array['schoolwork_items','schoolwork_extractions','schoolwork_sources','schoolwork_relations','schoolwork_history'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from anon,authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;

-- Results survive a failed reconciliation. An abandoned API request can be claimed again.
create function public.claim_schoolwork(batch jsonb, token uuid) returns setof public.schoolwork_extractions
language sql set search_path = public as $$
 insert into schoolwork_extractions as e(classwork_id,file_id,fingerprint,prompt_version,historical,claim,claimed_at,attempts)
 select x.classwork_id,x.file_id,x.fingerprint,x.prompt_version,x.historical,token,now(),1
 from jsonb_to_recordset(batch) x(classwork_id uuid,file_id uuid,fingerprint text,prompt_version text,historical boolean)
 order by x.fingerprint
 on conflict(fingerprint) do update set claim=token,claimed_at=now(),attempts=e.attempts+1,failure=null
 where e.result is null and (e.claim is null or e.claimed_at < now()-interval '10 minutes')
 returning e.*
$$;

-- Commit one class at a time. If another run or parent won, recompute using the cached extractions.
create function public.apply_schoolwork(course uuid, revision bigint, changes jsonb, day_key date)
returns void language plpgsql set search_path = public as $$
declare
 x jsonb; d jsonb; meta jsonb; prev schoolwork_items; a assignments; aid uuid; iid uuid; old_id uuid;
begin
 update classes set schoolwork_revision=schoolwork_revision+1 where id=course and schoolwork_revision=revision;
 if not found then raise exception 'Schoolwork changed. Reload and try again.'; end if;
 for x in select * from jsonb_array_elements(changes->'items') loop
  iid := (x->>'id')::uuid;
  aid := (x->>'assignment_id')::uuid;
  d := x->'doc';
  select * into prev from schoolwork_items where id=iid;
  if prev.class_id <> course then raise exception 'Wrong class'; end if;
  if aid is not null then
   select * into a from assignments where id=aid and class_id=course for update;
   meta := jsonb_build_object('id',iid,'state',x->>'state','kind',d->>'kind','mode',d->>'mode',
     'locked',x->'locked','requirements',d->'requirements','topics',d->'topics','override',d->'override','time',d->'time');
   if a.id is null then
    if x->>'expected' is not null then raise exception 'Assignment removed during review'; end if;
    insert into assignments(id,class_id,title,description,due_date,type,dedupe_key,posted_date,schoolwork,classwork_id)
    values(aid,course,d->>'title',d->>'description',(d->>'date')::date,d->>'type','schoolwork:'||iid,(d->>'posted')::date,meta,(d->>'formal')::uuid);
    update assignments t set classroom_status=w.classroom_status,grade=w.grade,points=w.points,source_url=w.source_url,
     status=case when w.classroom_status ~* 'graded|returned' then 'graded' when w.classroom_status ~* 'submitted|turned in|handed in' then 'submitted' when w.classroom_status ~* 'missing' then 'missing' else 'assigned' end
     from classwork w where w.id=t.classwork_id and t.id=aid;
    if not (x->>'quiet')::boolean then
     insert into homework_changes(assignment_id,class_id,day,kind) values(aid,course,day_key,'new');
    end if;
   else
    if a.updated_at is distinct from (x->>'expected')::timestamptz then raise exception 'Assignment changed. Retry.'; end if;
    update assignments set schoolwork=meta,updated_at=now(),
     classwork_id=coalesce(classwork_id,(d->>'formal')::uuid),
     due_date=case when parent_edited then due_date else (d->>'date')::date end,
     title=case when parent_edited or (classwork_id is not null and not (x->>'locked')::boolean) then title else d->>'title' end,
     description=case when parent_edited or classwork_id is not null then description else d->>'description' end,
     type=case when parent_edited then type else d->>'type' end
     where id=aid;
    if not (x->>'quiet')::boolean and not a.parent_edited and a.due_date is distinct from (d->>'date')::date then
     insert into homework_changes(assignment_id,class_id,day,kind,from_value,to_value)
     values(aid,course,day_key,'due',a.due_date::text,d->>'date');
    end if;
   end if;
   update question_sets set target_date=(d->>'date')::date where assignment_id=aid and target_date is distinct from (d->>'date')::date;
   if x->>'state'='cancelled' and prev.state is distinct from 'cancelled' and not (x->>'quiet')::boolean then
    insert into homework_changes(assignment_id,class_id,day,kind,to_value) values(aid,course,day_key,'marked','cancelled');
   end if;
  end if;
  -- When a formal assignment follows a differently worded Stream task, retain the old row for audit.
  old_id := (x->>'absorb')::uuid;
  if old_id is not null and old_id<>aid then
   update assignments set schoolwork=coalesce(schoolwork,'{}')||jsonb_build_object('state','merged','into',aid)
   where id=old_id and class_id=course;
   if not found then raise exception 'Missing merge source'; end if;
   update assignments t set student_done_at=coalesce(t.student_done_at,s.student_done_at),
    parent_mark=coalesce(t.parent_mark,s.parent_mark),parent_mark_at=coalesce(t.parent_mark_at,s.parent_mark_at)
   from assignments s where t.id=aid and s.id=old_id;
   update question_sets set assignment_id=aid,target_date=(d->>'date')::date where assignment_id=old_id;
   update homework_changes set assignment_id=aid where assignment_id=old_id;
  end if;
  insert into schoolwork_items(id,class_id,assignment_id,state,doc,locked)
   values(iid,course,aid,x->>'state',d,(x->>'locked')::boolean)
   on conflict(id) do update set assignment_id=excluded.assignment_id,doc=excluded.doc,state=excluded.state,locked=excluded.locked,updated_at=now();
  if prev.doc is distinct from d or prev.state is distinct from x->>'state' or prev.locked is distinct from (x->>'locked')::boolean then
   insert into schoolwork_history(item_id,before_doc,after_doc,reason)
    values(iid,coalesce(prev.doc||jsonb_build_object('state',prev.state),x->'earlier',case when a.id=aid then jsonb_build_object('date',a.due_date,'title',a.title) end),d||jsonb_build_object('state',x->>'state'),x->>'reason');
  end if;
 end loop;
 insert into schoolwork_sources(extraction_id,position,item_id,evidence)
 select * from jsonb_to_recordset(changes->'sources') s(extraction_id uuid,position integer,item_id uuid,evidence jsonb)
 on conflict(extraction_id,position) do update set item_id=excluded.item_id;
 insert into schoolwork_relations(item_id,related_id)
 select * from jsonb_to_recordset(changes->'links') l(item_id uuid,related_id uuid) on conflict do nothing;
 update schoolwork_extractions set applied_at=now() where id in (select value::uuid from jsonb_array_elements_text(changes->'done'));
end $$;
revoke execute on function public.claim_schoolwork(jsonb,uuid), public.apply_schoolwork(uuid,bigint,jsonb,date) from public,anon,authenticated;
grant execute on function public.claim_schoolwork(jsonb,uuid), public.apply_schoolwork(uuid,bigint,jsonb,date) to service_role;

import Link from "next/link";
import { Chapters, type CurriculumOptions } from "@/components/curriculum/Chapters";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { CATEGORY_LABEL } from "@/lib/classroom/category";
import { isLesson, newSince } from "@/lib/classroom/view";
import { latestFeedback } from "@/lib/coach/feedback";
import { curriculum, latest } from "@/lib/curriculum/view";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { assignable, assignedPractice } from "@/lib/practice/assign";
import { lessonSetStates } from "@/lib/practice/library";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkCategory, ClassworkChangeRow, ClassworkFileRow, ClassworkRow, CurriculumNoteRow, Profile } from "@/lib/types";
import { markClassworkSeen, setClassworkCategory } from "./actions";
import { AssignPanel, type PanelAssigned } from "./AssignPanel";
import { SummarizeNow } from "./SummarizeNow";

const chip = (on: boolean) => `rounded-full border px-3 py-1 ${on ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`;
const small = "rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-50";
const CATEGORIES = Object.keys(CATEGORY_LABEL) as ClassworkCategory[];
/** Class days shown for each class on the page that lists them all. */
const DAYS_IN_OVERVIEW = 3;
const SET_LABEL = { writing: "being written", checking: "being checked", ready: "ready", with_parent: "needs your review", failed: "could not be written" };

/**
 * What each class has been studying: chapter, section, what the class did and
 * what the teacher provided, newest first, from everything posted in Classroom.
 * Whether work was handed in and how it was marked is on Homework, not here.
 * Beside it, a parent picks lessons and assigns practice on them.
 */
export default async function ParentCurriculum({ searchParams }: { searchParams: Promise<{ class?: string }> }) {
  const profile = await requirePage("parent");
  const { class: only } = await searchParams;
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const today = localDate(students[0]?.timezone ?? profile.timezone);
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const everything = must(await db().from("classwork").select("*").order("position"), "classwork") as ClassworkRow[];
  const withWork = classes.filter((c) => everything.some((w) => w.class_id === c.id));
  const cls = only ? withWork.find((c) => c.id === only) ?? null : null;
  const rows = cls ? everything.filter((w) => w.class_id === cls.id) : everything;
  const files = rows.length ? (must(await db().from("classwork_files").select("*").in("classwork_id", rows.map((r) => r.id)), "classwork files") as ClassworkFileRow[]) : [];
  const notes = new Map((must(await db().from("curriculum_notes").select("*"), "curriculum notes") as CurriculumNoteRow[]).map((n) => [n.classwork_id, n]));
  const waiting = everything.filter((w) => !w.removed_at && !notes.has(w.id)).length;

  const linked = must(await db().from("assignments").select("id, classwork_id").not("classwork_id", "is", null), "linked homework") as { id: string; classwork_id: string }[];
  const homework = new Map(linked.map((a) => [a.classwork_id, a.id]));
  const seenAt = profile.classwork_seen_at ?? null;
  const since = seenAt ?? `${addDays(today, -14)}T00:00:00.000Z`;
  const changes = must(await db().from("classwork_changes").select("*").gt("created_at", since).order("created_at", { ascending: false }).limit(1000), "classwork changes") as ClassworkChangeRow[];
  const fresh = newSince(everything, changes, seenAt, today);
  const newIn = (list: ClassworkRow[]) => list.filter((w) => fresh.has(w.id)).length;
  const lastRead = everything.reduce((d, w) => (w.last_seen > d ? w.last_seen : d), "");

  const control = (row: ClassworkRow) => (
    <form action={setClassworkCategory} className="flex flex-wrap items-center gap-1.5">
      <input type="hidden" name="id" value={row.id} />
      <label htmlFor={`cat-${row.id}`}>{row.category_locked ? "Type set by you:" : "Filed as:"}</label>
      <select id={`cat-${row.id}`} name="category" defaultValue={row.category} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs text-stone-800">
        {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        <option value="auto">Decide automatically</option>
      </select>
      <button className={small}>Save</button>
    </form>
  );
  // Only for hand-ins on posts that are not homework: the rest is on the Homework page.
  const feedback = await latestFeedback(rows.filter((r) => r.submitted.length > 0 && !homework.has(r.id)).map((r) => r.id));
  const practice = new Map([...(await lessonSetStates(rows.filter(isLesson).map((r) => r.id)))].map(([id, s]) => [id, { href: `/parent/sets/${s.id}`, label: SET_LABEL[s.state] }]));
  const options: CurriculumOptions = { today, files, fileBase: "/api/parent/classwork/file", fresh, homework, practice, feedback, control };
  const href = (id: string | null) => (id ? `/parent/curriculum?class=${id}` : "/parent/curriculum");

  const overview = (c: ClassRow) => {
    const mine = rows.filter((w) => w.class_id === c.id);
    const n = newIn(mine);
    return (
      <Card key={c.id}>
        <H2>
          <Link href={href(c.id)} className="underline decoration-stone-300">{c.name}</Link>{n > 0 && <> <Badge tone="indigo">{n} new</Badge></>}
        </H2>
        <Chapters chapters={latest(curriculum(mine, notes), DAYS_IN_OVERVIEW)} {...options} />
        <p className="mt-3 text-sm"><Link href={href(c.id)} className="font-medium text-indigo-700 underline">Whole curriculum ({mine.length} {mine.length === 1 ? "post" : "posts"})</Link></p>
      </Card>
    );
  };
  // Assigning practice: what can be ticked follows the class filter; what is assigned is always all of it.
  const student = students[0] ?? null;
  const tz = student?.timezone ?? profile.timezone;
  const pickable = assignable(cls ? [cls] : classes, rows, files, notes, today).map((c) => ({ ...c, chapters: c.chapters.map((ch) => ({ title: ch.title, lessons: ch.lessons.map(({ id, title, when }) => ({ id, title, when })) })) }));
  const given = student ? await assignedPractice(student.id, today) : { pending: [], done: [] };
  const finishedOn = (at: string) => localDate(tz, new Date(at));
  const assigned: PanelAssigned[] = [
    ...given.pending.map((a) => ({ id: a.assignment.id, title: a.entry.set.title, href: `/parent/sets/${a.entry.set.id}`, line: `${a.dueLabel} · ${a.entry.active ? "started" : SET_LABEL[a.entry.state]}`, done: false })),
    ...given.done.filter((a) => finishedOn(a.done!.finished_at!) >= addDays(today, -7))
      .map((a) => ({ id: a.assignment.id, title: a.entry.set.title, href: `/parent/sets/${a.entry.set.id}`, line: `Finished ${prettyDate(finishedOn(a.done!.finished_at!))}`, done: true })),
  ];
  const on = withWork.filter((c) => c.active);
  const off = withWork.filter((c) => !c.active);

  return (
    // data-wide: the parent layout gives this page room for the panel on the right.
    <div data-wide className="space-y-5 [overflow-wrap:anywhere] lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-x-6 lg:gap-y-5 lg:space-y-0">
      <div className="space-y-5 lg:col-start-1">
      <h1 className="text-2xl font-bold tracking-tight">Curriculum</h1>
      <p className="text-sm text-stone-600">
        What each class has been studying, newest first: the chapter, the lesson, what the class did and what the teacher provided, from everything posted in Google Classroom{lastRead && <>, as of {prettyDate(lastRead.slice(0, 10))}</>}. Whether work was handed in and how it was marked is in <Link href="/parent/homework" className="underline">Homework</Link>.
      </p>

      <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
        <Link href={href(null)} className={chip(!cls)}>All classes</Link>
        {withWork.map((c) => {
          const n = newIn(everything.filter((w) => w.class_id === c.id));
          return <Link key={c.id} href={href(c.id)} className={chip(cls?.id === c.id)}>{c.name}{n > 0 && <span className="ml-1 text-indigo-700">· {n} new</span>}</Link>;
        })}
      </nav>
      </div>

      {everything.length > 0 && (
        <aside className="lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:rounded-2xl">
          <AssignPanel key={cls?.id ?? "all"} classes={pickable} classId={cls?.id ?? null} today={today} tomorrow={addDays(today, 1)} assigned={assigned} />
        </aside>
      )}

      <div className="space-y-5 lg:col-start-1">

      {fresh.size > 0 && (
        <form action={markClassworkSeen} className="flex items-center gap-2 text-sm text-stone-600">
          <span>{fresh.size} new or changed{seenAt ? " since you last looked" : " in the last two weeks"}</span>
          <button className={small}>Mark all seen</button>
        </form>
      )}
      <SummarizeNow waiting={waiting} />

      {everything.length === 0 ? (
        <Card><Empty>Nothing has been read from Google Classroom yet. See “Classroom” under <Link href="/parent/settings" className="underline">Settings</Link>.</Empty></Card>
      ) : cls ? (
        <Card>
          <H2>{cls.name} <Badge>{rows.length}</Badge>{!cls.active && <> <Badge>practice switched off</Badge></>}</H2>
          <Chapters chapters={curriculum(rows, notes)} {...options} />
        </Card>
      ) : (
        <>
          {on.map(overview)}
          {off.length > 0 && on.length > 0 && <h2 className="pt-2 text-sm font-semibold text-stone-600">Other Classroom spaces</h2>}
          {off.map(overview)}
        </>
      )}
      </div>
    </div>
  );
}

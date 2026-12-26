import { notices } from "@/lib/schoolwork/view";
import Link from "next/link";
import { latestFeedback } from "@/lib/coach/feedback";
import { sheetProgress } from "@/lib/coach/sheets";
import { ClassworkItem, TopicList, type ItemOptions } from "@/components/classwork/Items";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { CATEGORY_LABEL } from "@/lib/classroom/category";
import { assignmentsTab, classDays, isAssigned, isLesson, lessonsTab, newSince, TAB_LABEL, TABS, tabOf, type DayGroup } from "@/lib/classroom/view";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { lessonSetStates } from "@/lib/practice/library";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkCategory, ClassworkChangeRow, ClassworkFileRow, ClassworkRow, Profile } from "@/lib/types";
import { markClassworkSeen, setClassworkCategory } from "./actions";

const chip = (on: boolean) => `rounded-full border px-3 py-1 ${on ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`;
const small = "rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-50";
const CATEGORIES = Object.keys(CATEGORY_LABEL) as ClassworkCategory[];

export default async function ParentClasswork({ searchParams }: { searchParams: Promise<{ class?: string; tab?: string }> }) {
  const profile = await requirePage("parent");
  const { class: only, tab: tabParam } = await searchParams;
  const tab = tabOf(tabParam);
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const today = localDate(students[0]?.timezone ?? profile.timezone);
  const {review}=await notices(today);
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const everything = must(await db().from("classwork").select("*").order("position"), "classwork") as ClassworkRow[];
  const withWork = classes.filter((c) => everything.some((w) => w.class_id === c.id));
  const cls = only ? withWork.find((c) => c.id === only) ?? null : null;
  const rows = cls ? everything.filter((w) => w.class_id === cls.id) : everything;
  const files = rows.length ? (must(await db().from("classwork_files").select("*").in("classwork_id", rows.map((r) => r.id)), "classwork files") as ClassworkFileRow[]) : [];

  const linked = must(await db().from("assignments").select("id, classwork_id").not("classwork_id", "is", null), "linked homework") as { id: string; classwork_id: string }[];
  const assignmentByPost = new Map(linked.map((a) => [a.classwork_id, a.id]));
  const seenAt = profile.classwork_seen_at ?? null;
  const since = seenAt ?? `${addDays(today, -14)}T00:00:00.000Z`;
  const changes = must(await db().from("classwork_changes").select("*").gt("created_at", since).order("created_at", { ascending: false }).limit(1000), "classwork changes") as ClassworkChangeRow[];
  const fresh = newSince(everything, changes, seenAt, today);
  const newIn = (list: ClassworkRow[]) => list.filter((w) => fresh.has(w.id)).length;
  const lastRead = everything.reduce((d, w) => (w.last_seen > d ? w.last_seen : d), "");

  const href = (o: { class?: string | null; tab?: string }) => {
    const q = new URLSearchParams();
    const c = o.class === undefined ? cls?.id : o.class;
    const t = o.tab ?? tab;
    if (c) q.set("class", c);
    if (t !== "assignments") q.set("tab", t);
    return `/parent/classwork${q.size ? `?${q}` : ""}`;
  };

  const control = (row: ClassworkRow) => (
    <>
      {assignmentByPost.has(row.id) && (
        <Link className="inline-block py-1 text-sm font-medium text-indigo-700 underline" href={`/parent/homework/${assignmentByPost.get(row.id)}`}>View assignment</Link>
      )}
      <details className="mt-1 text-xs text-stone-500">
        <summary className="cursor-pointer">{row.category_locked ? "Type set by you" : "Wrong type?"}</summary>
        <form action={setClassworkCategory} className="mt-1 flex flex-wrap items-center gap-1.5">
          <input type="hidden" name="id" value={row.id} />
          <label className="sr-only" htmlFor={`cat-${row.id}`}>What is this item?</label>
          <select id={`cat-${row.id}`} name="category" defaultValue={row.category} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs text-stone-800">
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            <option value="auto">Decide automatically</option>
          </select>
          <button className={small}>Save</button>
        </form>
      </details>
    </>
  );
  const feedback = await latestFeedback(rows.filter((r) => r.submitted.length > 0).map((r) => r.id));
  const progress = await sheetProgress(rows.filter((r) => r.submitted.length > 0 && !/graded|returned/i.test(r.classroom_status ?? "")).map((r) => r.id));
  const SET_LABEL = { writing: "being written", checking: "being checked", ready: "ready", with_parent: "needs your review", failed: "could not be written" };
  const practice = new Map([...(await lessonSetStates(rows.filter(isLesson).map((r) => r.id)))].map(([id, s]) => [id, { href: `/parent/sets/${s.id}`, label: SET_LABEL[s.state] }]));
  const options: ItemOptions = { files, fileBase: "/api/parent/classwork/file", fresh, control, feedback, progress, practice, thumbs: tab !== "assignments" };
  const shown = cls ? [cls] : withWork;
  const counts = { assignments: rows.filter(isAssigned).length, lessons: rows.filter(isLesson).length, days: rows.length };

  const Days = ({ days }: { days: DayGroup<ClassworkRow>[] }) => (
    <div className="space-y-4">
      {days.map((d) => (
        <section key={d.day}>
          <h3 className="text-sm font-semibold text-stone-900">{prettyDate(d.day)}</h3>
          <ul className="divide-y divide-stone-100">
            {d.items.map((r) => (
              <ClassworkItem key={r.id} row={r} {...options} lead={cls ? undefined : (row) => <span className="text-sm text-stone-500">{classes.find((c) => c.id === row.class_id)?.name} · </span>} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );

  return (
    <div className="space-y-5 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-bold tracking-tight">Classwork</h1>
      <Link className="inline-block text-sm font-semibold text-indigo-700 underline" href="/parent/classwork/review">Schoolwork · Needs review ({review})</Link>
      <p className="text-sm text-stone-600">
        Google Classroom posts and resources{lastRead && <>, as of {prettyDate(lastRead.slice(0, 10))}</>}. Open Lessons for notes, slides and practice games. Work with a due date also appears in <Link href="/parent/homework" className="underline">Homework</Link>.
      </p>

      <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
        <Link href={href({ class: null })} className={chip(!cls)}>All classes</Link>
        {withWork.map((c) => {
          const n = newIn(everything.filter((w) => w.class_id === c.id));
          return <Link key={c.id} href={href({ class: c.id })} className={chip(cls?.id === c.id)}>{c.name}{n > 0 && <span className="ml-1 text-indigo-700">· {n} new</span>}</Link>;
        })}
      </nav>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200">
        <nav aria-label="View" className="flex w-full justify-between gap-1 text-xs sm:w-auto sm:text-sm">
          {TABS.map((t) => (
            <Link key={t} href={href({ tab: t })} aria-current={t === tab ? "page" : undefined} className={`-mb-px border-b-2 px-0.5 py-2 font-medium sm:px-3 ${t === tab ? "border-indigo-600 text-indigo-800" : "border-transparent text-stone-600 hover:text-stone-900"}`}>
              {TAB_LABEL[t]} <span className="font-normal text-stone-500">{counts[t]}</span>
            </Link>
          ))}
        </nav>
        {fresh.size > 0 && (
          <form action={markClassworkSeen} className="flex items-center gap-2 pb-1.5 text-sm text-stone-600">
            <span>{fresh.size} new or changed{seenAt ? " since you last looked" : " in the last two weeks"}</span>
            <button className={small}>Mark all seen</button>
          </form>
        )}
      </div>

      {everything.length === 0 ? (
        <Card><Empty>Nothing has been read from Google Classroom yet. See “Classroom” under <Link href="/parent/settings" className="underline">Settings</Link>.</Empty></Card>
      ) : tab === "days" ? (
        (() => {
          const { recent, earlier } = classDays(rows, today);
          return (
            <>
              <Card>
                <H2>Last 30 days</H2>
                {recent.length === 0 ? <Empty>Nothing was posted in the last 30 days.</Empty> : <Days days={recent} />}
              </Card>
              {earlier.length > 0 && (
                <Card>
                  <details>
                    <summary className="cursor-pointer font-semibold">Earlier ({earlier.reduce((n, d) => n + d.items.length, 0)} items)</summary>
                    <div className="mt-3"><Days days={earlier} /></div>
                  </details>
                </Card>
              )}
            </>
          );
        })()
      ) : (
        <>
          {counts[tab] === 0 && <Card><Empty>{tab === "assignments" ? "No assignments or tests on record." : "No lesson notes, practice or resources on record."}</Empty></Card>}
          {shown.map((c) => {
            const mine = rows.filter((w) => w.class_id === c.id);
            const groups = tab === "assignments" ? assignmentsTab(mine) : lessonsTab(mine);
            if (groups.length === 0) return null;
            const n = newIn(groups.flatMap((g) => g.items));
            return (
              <Card key={c.id}>
                <H2>
                  {cls ? TAB_LABEL[tab] : <Link href={href({ class: c.id })} className="underline decoration-stone-300">{c.name}</Link>}{" "}
                  <Badge>{groups.reduce((sum, g) => sum + g.items.length, 0)}</Badge>{n > 0 && <> <Badge tone="indigo">{n} new</Badge></>}{!c.active && <> <Badge>practice switched off</Badge></>}
                </H2>
                <TopicList groups={groups} openFirst={Boolean(cls)} {...options} />
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}

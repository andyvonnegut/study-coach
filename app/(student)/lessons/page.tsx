import { schoolworkIndex } from "@/lib/schoolwork/view";
import { Evidence } from "@/components/classwork/Evidence";
import Link from "next/link";
import { TopicList } from "@/components/classwork/Items";
import { MakePractice, PRACTICE_NOTICES, SetAction } from "@/components/practice/SetAction";
import { Card, Empty, H2, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { isLesson, lessonsTab } from "@/lib/classroom/view";
import { canPractise, MIN_SET_USD } from "@/lib/practice/lessons";
import { byLesson, library } from "@/lib/practice/library";
import { allowance } from "@/lib/practice/limit";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, ClassworkRow } from "@/lib/types";

const chip = (on: boolean) => `rounded-full border px-3 py-1 ${on ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`;
const link = "text-sm font-medium text-indigo-700 underline";

/**
 * Notes, slides, readings and practice games the teachers posted, by class and
 * unit. Any lesson with something to read can be turned into practice here, and
 * several lessons of one class into a review.
 */
export default async function StudentLessons({ searchParams }: { searchParams: Promise<{ class?: string; notice?: string }> }) {
  const profile = await requirePage("student");
  const { class: only, notice } = await searchParams;
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const all = (must(await db().from("classwork").select("*").is("removed_at", null).order("position"), "classwork") as ClassworkRow[]).filter(isLesson);
  const withLessons = classes.filter((c) => all.some((w) => w.class_id === c.id));
  const cls = only ? withLessons.find((c) => c.id === only) ?? null : null;
  const rows = cls ? all.filter((w) => w.class_id === cls.id) : all;
  const files = rows.length ? (must(await db().from("classwork_files").select("*").in("classwork_id", rows.map((r) => r.id)), "classwork files") as ClassworkFileRow[]) : [];
  const sets = byLesson(await library(profile.id));
  const { left } = await allowance(profile.id, profile.timezone);
  const capped = left < MIN_SET_USD;
  const back = cls ? `/lessons?class=${cls.id}` : "/lessons";
  const usable = new Set(rows.filter((r) => canPractise(r, files)).map((r) => r.id));

  const index=await schoolworkIndex();
  const resources=index.all.filter(i=>(!cls||cls.id===i.class_id)&&["lesson","optional","material"].includes(i.doc.kind));
  const control = (row: ClassworkRow) => {
    if (!usable.has(row.id)) return null;
    const entry = sets.get(row.id);
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        {entry && <SetAction entry={entry} />}
        {!entry && !capped && <MakePractice lessons={[row.id]} back={back} label="Make practice" />}
        {entry?.state === "ready" && entry.finished.length > 0 && !capped && <MakePractice lessons={[row.id]} back={back} label="New questions" fresh quiet />}
        {entry?.state === "failed" && !capped && <MakePractice lessons={[row.id]} back={back} label="Try again" fresh quiet />}
        {entry?.state === "ready" && <Link href={`/practice/sets/${entry.set.id}`} className="text-xs text-stone-500 underline">about this set</Link>}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Lessons</h1>
        <Link href="/practice" className={link}>My practice</Link>
      </div>
      <p className="text-sm text-stone-600">Class notes, slides, readings and practice games your teachers posted in Classroom. Press <span className="font-medium">Make practice</span> on a lesson to get questions on it, or build a review from several lessons of one class.</p>
      {notice && PRACTICE_NOTICES[notice] && <Notice>{PRACTICE_NOTICES[notice]}</Notice>}
      {capped && !notice && <Notice>{PRACTICE_NOTICES.limit}</Notice>}

      {resources.length>0 && <Card><details><summary className="cursor-pointer font-semibold">Study materials and optional practice · {resources.length}</summary>
      {resources.map(i=><div key={i.id} className="border-b border-stone-100 py-3 text-sm"><p className="font-medium">{i.doc.title} · {classes.find(c=>c.id===i.class_id)?.name}</p><p>{i.doc.topics.join(" · ")}</p><Evidence index={index} id={i.id}/></div>)}</details></Card>}
      {withLessons.length > 1 && (
        <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
          <Link href="/lessons" className={chip(!cls)}>All classes</Link>
          {withLessons.map((c) => <Link key={c.id} href={`/lessons?class=${c.id}`} className={chip(cls?.id === c.id)}>{c.name}</Link>)}
        </nav>
      )}

      {rows.length === 0 && <Card><Empty>Nothing here yet.</Empty></Card>}
      {(cls ? [cls] : withLessons).map((c) => {
        const mine = rows.filter((w) => w.class_id === c.id);
        const count = mine.filter((w) => usable.has(w.id)).length;
        return (
          <Card key={c.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <H2>{c.name}</H2>
              {count > 1 && c.active && <Link href={`/lessons/review?class=${c.id}`} className={link}>Build a review</Link>}
            </div>
            <TopicList
              groups={lessonsTab(mine)}
              openFirst={Boolean(cls)}
              files={files}
              fileBase="/api/student/classwork/file"
              plain
              thumbs
              control={c.active ? control : undefined}
              unitAction={(g) => {
                const n = g.items.filter((r) => usable.has(r.id)).length;
                if (!c.active || !g.topic || n < 2) return null;
                return <p className="pb-1 pl-1"><Link href={`/lessons/review?class=${c.id}&unit=${encodeURIComponent(g.topic)}`} className={link}>Practice this unit ({n} lessons)</Link></p>;
              }}
            />
          </Card>
        );
      })}
    </div>
  );
}

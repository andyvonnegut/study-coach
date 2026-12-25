import Link from "next/link";
import { PRACTICE_NOTICES } from "@/components/practice/SetAction";
import { Card, Empty, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { dayOf, isLesson, lessonsTab } from "@/lib/classroom/view";
import { prettyDate } from "@/lib/dates";
import { canPractise, EST_PER_PART_USD } from "@/lib/practice/lessons";
import { allowance } from "@/lib/practice/limit";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, ClassworkRow } from "@/lib/types";
import { makePractice } from "../actions";
import { ReviewPicker, type PickGroup } from "./ReviewPicker";

/** Several lessons of one class in one practice session, for studying a unit, a midterm or a final. */
export default async function BuildReview({ searchParams }: { searchParams: Promise<{ class?: string; unit?: string; notice?: string }> }) {
  const profile = await requirePage("student");
  const { class: classId, unit, notice } = await searchParams;
  const classes = must(await db().from("classes").select("*").eq("active", true).order("name"), "classes") as ClassRow[];
  const cls = classes.find((c) => c.id === classId) ?? null;

  let groups: PickGroup[] = [];
  if (cls) {
    const rows = (must(await db().from("classwork").select("*").eq("class_id", cls.id).is("removed_at", null).order("position"), "classwork") as ClassworkRow[]).filter(isLesson);
    const files = rows.length ? (must(await db().from("classwork_files").select("*").in("classwork_id", rows.map((r) => r.id)), "classwork files") as ClassworkFileRow[]) : [];
    groups = lessonsTab(rows.filter((r) => canPractise(r, files)))
      .map((g) => ({ topic: g.topic, items: g.items.map((r) => ({ id: r.id, title: r.title, when: prettyDate(dayOf(r)).replace(/^\w+, /, "") })) }))
      .filter((g) => g.items.length > 0);
  }
  const chosen = unit ? groups.filter((g) => g.topic === unit).flatMap((g) => g.items.map((i) => i.id)) : [];
  const { left } = await allowance(profile.id, profile.timezone);
  const capped = left < EST_PER_PART_USD;

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Build a review</h1>
        <Link href={cls ? `/lessons?class=${cls.id}` : "/lessons"} className="text-sm text-indigo-700 underline">Back to lessons</Link>
      </div>
      {notice && PRACTICE_NOTICES[notice] && <Notice>{PRACTICE_NOTICES[notice]}</Notice>}
      {capped && !notice && <Notice>{PRACTICE_NOTICES.limit}</Notice>}

      {!cls && (
        <Card>
          <p className="mb-2 text-sm text-stone-600">A review covers lessons from one class. Which class?</p>
          <ul className="space-y-1.5">
            {classes.map((c) => <li key={c.id}><Link href={`/lessons/review?class=${c.id}`} className="font-medium text-indigo-700 underline">{c.name}</Link></li>)}
          </ul>
        </Card>
      )}

      {cls && (
        <>
          <p className="text-sm text-stone-600">
            <span className="font-medium text-stone-800">{cls.name}.</span> Tick the lessons to study, or a whole unit. A few lessons gives about 10 questions; a whole term gives about 30, mixed up the way a test would be. It is saved under Practice, and you can stop and come back.
          </p>
          {groups.length === 0 ? <Card><Empty>No lessons here have notes or files to practise from yet.</Empty></Card> : (
            <ReviewPicker key={`${cls.id}|${unit ?? ""}`} groups={groups} chosen={chosen} action={makePractice} back={`/lessons/review?class=${cls.id}`} capped={capped} />
          )}
        </>
      )}
    </div>
  );
}

import Link from "next/link";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { localDate, prettyDate } from "@/lib/dates";
import { homeworkState, parentHomework } from "@/lib/homework";
import { scoreLabel } from "@/lib/aspen/score";
import { handedIn } from "@/lib/classroom/submission";
import { dueLabel, parentAssignments, type ParentAssignment } from "@/lib/parent-assignments";
import { db, must } from "@/lib/supabase/admin";
import type { ClassDayRow, ClassRow, Profile } from "@/lib/types";
import { HomeworkStatus } from "./HomeworkStatus";

export default async function ParentHomework({ searchParams }: { searchParams: Promise<{ class?: string; marked?: string }> }) {
  await requirePage("parent");
  const { class: only, marked } = await searchParams;
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const today = localDate(students[0]?.timezone ?? "America/New_York");
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const everything = await parentAssignments();
  const all = only ? everything.filter((a) => a.class_id === only) : everything;
  const g = parentHomework(all, today);
  const lastMarked = g.closed.find((a) => a.id === marked && a.parent_mark);
  const days = must(await db().from("class_days").select("*").eq("day", today), "class days") as ClassDayRow[];
  const withWork = classes.filter((c) => everything.some((a) => a.class_id === c.id));

  const tz = students[0]?.timezone ?? "America/New_York";
  const row = (a: ParentAssignment) => {
    const s = homeworkState(a, today);
    const score = scoreLabel(a.gradebook?.score);
    return (
      <li key={a.id} id={a.id} className="flex scroll-mt-4 flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3 target:bg-indigo-50">
        <div className="min-w-0 flex-1 basis-64 break-words">
          <Link href={`/parent/homework/${a.id}${only ? `?class=${a.class_id}` : ""}`} className="font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2">{a.title}</Link>
          <p className="text-sm text-stone-600">
            {className(a.class_id)} · {a.due_date ? `${a.due_date < today ? "was due" : "due"} ${dueLabel(a)}` : "no due date"}
            {a.classroom_status ? ` · Classroom: ${a.classroom_status}` : ""}{score ? ` · Gradebook: ${score}` : a.grade ? ` · grade ${a.grade}` : ""}
          </p>
          {a.classwork_id && handedIn(a.classroom_status) && (
            <p className="text-sm text-stone-600">
              {a.turned_in_at && `Turned in ${prettyDate(localDate(tz, new Date(a.turned_in_at)))} · `}
              <Link href={`/parent/homework/${a.id}#submitted`} className="text-indigo-700 underline">Submitted work</Link>
            </p>
          )}
          {a.note && s !== "done" && s !== "not_needed" && <p className="mt-0.5 text-sm text-stone-600">{a.note}</p>}
        </div>
        <HomeworkStatus a={a} today={today} list only={only} />
      </li>
    );
  };
  const list = (items: ParentAssignment[]) => <ul className="divide-y divide-stone-100">{items.map(row)}</ul>;
  const group = (heading: string, items: ParentAssignment[], tone: "red" | "gray" = "gray") => items.length > 0 && (
    <Card>
      <H2>{heading} <Badge tone={tone}>{items.length}</Badge></H2>
      {list(items)}
    </Card>
  );
  const archive = (heading: string, items: ParentAssignment[]) => items.length > 0 && (
    <Card>
      <details>
        <summary className="cursor-pointer font-semibold">{heading} ({items.length})</summary>
        {list(items)}
      </details>
    </Card>
  );

  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-bold tracking-tight">Homework</h1>
      {lastMarked && (
        <div id="marked" role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p>{lastMarked.title}</p>
          <HomeworkStatus a={lastMarked} today={today} list only={only} />
        </div>
      )}

      <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
        <Link href="/parent/homework" className={`rounded-full border px-3 py-1 ${!only ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`}>All classes</Link>
        {withWork.map((c) => (
          <Link key={c.id} href={`/parent/homework?class=${c.id}`} className={`rounded-full border px-3 py-1 ${only === c.id ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`}>{c.name}</Link>
        ))}
      </nav>

      {group("Missing or overdue", [...g.missing, ...g.olderMissing], "red")}
      {group("Due today", g.dueToday)}
      {group("Due tomorrow", g.dueTomorrow)}
      {group("Coming up", g.week)}
      {g.dueToday.length + g.dueTomorrow.length + g.week.length === 0 && <Empty>No additional assignments due in the next week.</Empty>}
      {group("Further ahead", g.later)}
      {archive("No due date", g.undated)}
      {archive("Done or not needed", g.closed)}
      {!only && days.length > 0 && (
        <Card>
          <details>
            <summary className="mb-2 cursor-pointer font-semibold">What changed today</summary>
            <ul className="space-y-1.5 text-sm">
              {days.sort((a, b) => b.new_count - a.new_count).map((d) => (
                <li key={d.id}>
                  <Badge tone={d.verdict === "new_work" ? "amber" : d.verdict === "unchanged" ? "gray" : "indigo"}>{d.verdict === "new_work" ? `${d.new_count} new` : d.verdict === "context_changed" ? "new info" : d.verdict === "minor" ? `${d.updated_count} updated` : "no change"}</Badge>{" "}
                  <span className="font-medium">{className(d.class_id)}</span> <span className="text-stone-600">{d.summary}</span>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      )}
      <p className="text-sm text-stone-600">Marking something done or not needed removes it from reminders here. This won’t submit it to Classroom. <Link href="/parent/curriculum" className="underline">See what each class is studying</Link></p>
    </div>
  );
}

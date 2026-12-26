import Link from "next/link";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { localDate, prettyDate } from "@/lib/dates";
import { homeworkState, parentHomework, parentStateLabel } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassDayRow, ClassRow, Profile } from "@/lib/types";
import { setHomeworkMark } from "../actions";

const TONE = { done: "green", says_done: "indigo", not_needed: "gray", missing: "red", todo: "amber" } as const;
const small = "rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50";

export default async function ParentHomework({ searchParams }: { searchParams: Promise<{ class?: string; marked?: string }> }) {
  await requirePage("parent");
  const { class: only, marked } = await searchParams;
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const today = localDate(students[0]?.timezone ?? "America/New_York");
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const everything = must(await db().from("assignments").select("*"), "assignments") as AssignmentRow[];
  const all = only ? everything.filter((a) => a.class_id === only) : everything;
  const g = parentHomework(all, today);
  const lastMarked = g.closed.find((a) => a.id === marked && a.parent_mark);
  const days = must(await db().from("class_days").select("*").eq("day", today), "class days") as ClassDayRow[];
  const withWork = classes.filter((c) => everything.some((a) => a.class_id === c.id));

  const markButton = (a: AssignmentRow, mark: string, children: string) => (
    <form action={setHomeworkMark}>
      <input type="hidden" name="id" value={a.id} />
      <input type="hidden" name="mark" value={mark} />
      <input type="hidden" name="list" value="homework" />
      {only && <input type="hidden" name="class" value={only} />}
      <button aria-label={`${children} · ${a.title}`} className={small}>{children}</button>
    </form>
  );
  const row = (a: AssignmentRow) => {
    const s = homeworkState(a, today);
    return (
      <li key={a.id} id={a.id} className="flex scroll-mt-4 flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3 target:bg-indigo-50">
        <div className="min-w-0 flex-1 basis-64 break-words">
          <p className="font-medium">{a.source_url ? <a href={a.source_url} target="_blank" rel="noreferrer" className="underline decoration-stone-300">{a.title}</a> : a.title}</p>
          <p className="text-sm text-stone-600">
            {className(a.class_id)} · {a.due_date ? `${a.due_date < today ? "was due" : "due"} ${prettyDate(a.due_date)}` : "no due date"}
            {a.classroom_status ? ` · Classroom: ${a.classroom_status}` : ""}{a.grade ? ` · grade ${a.grade}` : ""}
          </p>
          {a.note && s !== "done" && s !== "not_needed" && <p className="mt-0.5 text-sm text-stone-600">{a.note}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={TONE[s]}>{parentStateLabel(a, today, students[0]?.display_name)}</Badge>
          {s === "todo" || s === "missing" || s === "says_done" ? (
            <>{markButton(a, "parent_done", "Mark done")}{markButton(a, "not_needed", "Not needed")}</>
          ) : a.parent_mark ? markButton(a, "parent_undo", "Undo") : null}
          {s === "says_done" && markButton(a, "parent_clear", "Not done")}
        </div>
      </li>
    );
  };
  const list = (items: AssignmentRow[]) => <ul className="divide-y divide-stone-100">{items.map(row)}</ul>;
  const group = (heading: string, items: AssignmentRow[], tone: "red" | "indigo" | "gray" = "gray") => items.length > 0 && (
    <Card>
      <H2>{heading} <Badge tone={tone}>{items.length}</Badge></H2>
      {items === g.confirm && <p className="text-sm text-stone-600">Check whether these were handed in. Marking done here won’t submit work to Classroom.</p>}
      {list(items)}
    </Card>
  );
  const archive = (heading: string, items: AssignmentRow[]) => items.length > 0 && (
    <Card>
      <details>
        <summary className="cursor-pointer font-semibold">{heading} ({items.length})</summary>
        {list(items)}
      </details>
    </Card>
  );

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Homework</h1>
      {lastMarked && (
        <div id="marked" role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p>{lastMarked.title} · {parentStateLabel(lastMarked, today)}</p>
          {markButton(lastMarked, "parent_undo", "Undo")}
        </div>
      )}

      <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
        <Link href="/parent/homework" className={`rounded-full border px-3 py-1 ${!only ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`}>All classes</Link>
        {withWork.map((c) => (
          <Link key={c.id} href={`/parent/homework?class=${c.id}`} className={`rounded-full border px-3 py-1 ${only === c.id ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`}>{c.name}</Link>
        ))}
      </nav>

      {group("Missing or overdue", [...g.missing, ...g.olderMissing], "red")}
      {group("To confirm", g.confirm, "indigo")}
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
      <p className="text-sm text-stone-600">Marking something done or not needed removes it from reminders here. This won’t submit it to Classroom. <Link href="/parent/classwork" className="underline">View classroom materials</Link></p>
    </div>
  );
}

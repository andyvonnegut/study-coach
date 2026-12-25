import Link from "next/link";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { localDate, prettyDate } from "@/lib/dates";
import { groupHomework, homeworkState, stateLabel } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassDayRow, ClassRow, Profile } from "@/lib/types";
import { setHomeworkMark } from "../actions";

const TONE = { done: "green", says_done: "indigo", not_needed: "gray", missing: "red", todo: "amber" } as const;
const small = "rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-50";

export default async function ParentHomework({ searchParams }: { searchParams: Promise<{ class?: string }> }) {
  const profile = await requirePage("parent");
  const { class: only } = await searchParams;
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const today = localDate(students[0]?.timezone ?? profile.timezone);
  const classes = (must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[]);
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const everything = must(await db().from("assignments").select("*"), "assignments") as AssignmentRow[];
  const all = only ? everything.filter((a) => a.class_id === only) : everything;
  const { todo: open, missing, closed } = groupHomework(all, today);
  // Homework is work with a date to hand it in by. Anything open without one is kept out of the count.
  const todo = open.filter((a) => a.due_date);
  const undated = open.filter((a) => !a.due_date);
  const days = must(await db().from("class_days").select("*").eq("day", today), "class days") as ClassDayRow[];
  const withWork = classes.filter((c) => everything.some((a) => a.class_id === c.id));

  const Mark = ({ a, mark, children }: { a: AssignmentRow; mark: string; children: React.ReactNode }) => (
    <form action={setHomeworkMark}>
      <input type="hidden" name="id" value={a.id} />
      <input type="hidden" name="mark" value={mark} />
      <button className={small}>{children}</button>
    </form>
  );
  const Row = ({ a }: { a: AssignmentRow }) => {
    const s = homeworkState(a, today);
    return (
      <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="font-medium">{a.source_url ? <a href={a.source_url} target="_blank" rel="noreferrer" className="underline decoration-stone-300">{a.title}</a> : a.title}</p>
          <p className="text-sm text-stone-500">
            {className(a.class_id)} · {a.due_date ? `due ${prettyDate(a.due_date)}` : "no due date"}
            {a.classroom_status ? ` · Classroom: ${a.classroom_status}` : ""}{a.grade ? ` · grade ${a.grade}` : ""}
          </p>
          {a.note && s !== "done" && s !== "not_needed" && <p className="mt-0.5 text-sm text-stone-600">{a.note}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone={TONE[s]}>{stateLabel(s, students[0]?.display_name)}</Badge>
          {s === "todo" || s === "missing" || s === "says_done" ? (
            <><Mark a={a} mark="parent_done">Done</Mark><Mark a={a} mark="not_needed">Not needed</Mark></>
          ) : a.parent_mark ? (
            <Mark a={a} mark="parent_clear">Undo</Mark>
          ) : null}
          {s === "says_done" && <Mark a={a} mark="parent_clear">Not done</Mark>}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Homework</h1>
      <p className="text-sm text-stone-600">Homework is work with a due date, or that Classroom calls missing. Done means Classroom shows it turned in or graded, or you marked it done. “Not needed” takes an old or optional item off the lists and out of the daily email. Notes, slides and everything else a teacher posted are under <Link href="/parent/classwork" className="underline">Classwork</Link>.</p>

      <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
        <Link href="/parent/homework" className={`rounded-full border px-3 py-1 ${!only ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`}>All classes</Link>
        {withWork.map((c) => (
          <Link key={c.id} href={`/parent/homework?class=${c.id}`} className={`rounded-full border px-3 py-1 ${only === c.id ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`}>{c.name}</Link>
        ))}
      </nav>

      {!only && (
        <Card>
          <H2>What changed today</H2>
          {days.length === 0 ? <Empty>Nothing new has come in today.</Empty> : (
            <ul className="space-y-1.5 text-sm">
              {days.sort((a, b) => b.new_count - a.new_count).map((d) => (
                <li key={d.id}>
                  <Badge tone={d.verdict === "new_work" ? "amber" : d.verdict === "unchanged" ? "gray" : "indigo"}>{d.verdict === "new_work" ? `${d.new_count} new` : d.verdict === "context_changed" ? "new info" : d.verdict === "minor" ? `${d.updated_count} updated` : "no change"}</Badge>{" "}
                  <span className="font-medium">{className(d.class_id)}</span> <span className="text-stone-600">{d.summary}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card>
        <H2>To do <Badge>{todo.length}</Badge></H2>
        {todo.length === 0 ? <Empty>Nothing open.</Empty> : <ul className="divide-y divide-stone-100">{todo.map((a) => <Row key={a.id} a={a} />)}</ul>}
        {undated.length > 0 && (
          <details className="mt-3 border-t border-stone-100 pt-3">
            <summary className="cursor-pointer text-sm text-stone-600">{undated.length} open with no due date (not counted as homework)</summary>
            <p className="mt-1 text-sm text-stone-500">Usually notes or classwork a teacher posted without a date. Mark one “Not needed” to clear it; lesson material is under <Link href="/parent/classwork?tab=lessons" className="underline">Classwork</Link>.</p>
            <ul className="divide-y divide-stone-100">{undated.map((a) => <Row key={a.id} a={a} />)}</ul>
          </details>
        )}
      </Card>
      <Card>
        <H2>Missing <Badge tone="red">{missing.length}</Badge></H2>
        {missing.length === 0 ? <Empty>Nothing missing.</Empty> : <ul className="divide-y divide-stone-100">{missing.map((a) => <Row key={a.id} a={a} />)}</ul>}
      </Card>
      <Card>
        <details>
          <summary className="cursor-pointer font-semibold">Done or not needed ({closed.length})</summary>
          <ul className="mt-2 divide-y divide-stone-100">{closed.map((a) => <Row key={a.id} a={a} />)}</ul>
        </details>
      </Card>
    </div>
  );
}

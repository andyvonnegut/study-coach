import Link from "next/link";
import { Badge, Card, Empty, H2, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { addDays, daysBetween, localDate, prettyDate } from "@/lib/dates";
import { isOpen } from "@/lib/homework";
import { getLlmStatus } from "@/lib/llm";
import { friendlyLlmMessage } from "@/lib/llm-errors";
import { recommendedSets } from "@/lib/session/recommend";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, QuestionSetRow, SessionRow } from "@/lib/types";

const NOTICES: Record<string, string> = {
  unavailable: "That practice set isn't available any more. Here's what's ready now.",
  error: "Couldn't start that practice set. Try again.",
};

export default async function StudentHome({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const profile = await requirePage("student");
  const { notice } = await searchParams;
  const today = localDate(profile.timezone);
  const classes = must(await db().from("classes").select("*").eq("active", true), "classes") as ClassRow[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const assignments = (must(await db().from("assignments").select("*").gte("due_date", addDays(today, -14)).lte("due_date", addDays(today, 7)).order("due_date"), "assignments") as AssignmentRow[])
    .filter((a) => classes.some((c) => c.id === a.class_id) && isOpen(a, today));
  const upcoming = assignments.filter((a) => a.due_date! >= today);
  const overdue = assignments.filter((a) => a.due_date! < today || a.status === "missing").filter((a) => !upcoming.includes(a) || a.status === "missing");
  const sets = await recommendedSets(profile.id);
  const [first, ...rest] = sets;
  const done = must(await db().from("sessions").select("*").eq("student_id", profile.id).eq("state", "finished").order("finished_at", { ascending: false }).limit(3), "sessions") as SessionRow[];
  const doneSets = done.length ? (must(await db().from("question_sets").select("id, title").in("id", done.map((d) => d.set_id)), "sets") as Pick<QuestionSetRow, "id" | "title">[]) : [];
  const status = await getLlmStatus();

  const dueLabel = (d: string) => {
    const n = daysBetween(today, d);
    return n === 0 ? "today" : n === 1 ? "tomorrow" : n < 0 ? `was due ${prettyDate(d)}` : prettyDate(d);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Hi {profile.display_name || "there"}</h1>
      {notice && NOTICES[notice] && <Notice>{NOTICES[notice]}</Notice>}
      {status && <Notice tone="red">{friendlyLlmMessage(status.code, "student")}</Notice>}

      <Card className="text-center">
        {first ? (
          <>
            <p className="text-sm text-stone-600">Today&apos;s practice</p>
            <p className="mb-4 mt-1 text-lg font-semibold">{first.set.title}</p>
            <a href={`/practice/start?set=${first.set.id}`} className="block rounded-2xl bg-indigo-600 px-6 py-5 text-xl font-bold text-white shadow-sm active:bg-indigo-700">
              {first.active ? "Keep going" : "Start practice"}
            </a>
            {first.set.target_date && <p className="mt-3 text-sm text-stone-500">For work due {dueLabel(first.set.target_date)}</p>}
          </>
        ) : (
          <>
            <p className="text-lg font-semibold">No practice waiting</p>
            <p className="mt-1 text-sm text-stone-600">New practice shows up here when there&apos;s work coming due or a new lesson. You can also make some from any lesson.</p>
          </>
        )}
      </Card>

      {rest.length > 0 && (
        <Card>
          <H2>More practice</H2>
          <ul className="divide-y divide-stone-100">
            {rest.slice(0, 5).map(({ set, active }) => (
              <li key={set.id} className="flex items-center justify-between gap-3 py-2.5">
                <span>{set.title}</span>
                <a href={`/practice/start?set=${set.id}`} className="shrink-0 rounded-lg border border-stone-300 px-3 py-1.5 text-sm font-medium">{active ? "Continue" : "Start"}</a>
              </li>
            ))}
          </ul>
          {rest.length > 5 && <p className="mt-2 text-sm"><Link href="/practice" className="text-indigo-700 underline">See all {sets.length} practice sets</Link></p>}
        </Card>
      )}

      <Card>
        <H2>Lessons and practice</H2>
        <p className="text-sm text-stone-600">Make practice from any lesson, or build a review of a unit or a whole term.</p>
        <p className="mt-2 flex flex-wrap gap-2">
          <Link href="/lessons" className="inline-flex rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700">Lessons</Link>
          <Link href="/practice" className="inline-flex rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-stone-50">All my practice</Link>
        </p>
      </Card>

      <Card>
        <H2>Due soon</H2>
        <p className="-mt-1 mb-1 text-sm"><Link href="/homework" className="text-indigo-700 underline">See all homework and tick off what you&apos;ve done</Link></p>
        {upcoming.length === 0 ? <Empty>Nothing due in the next week.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {upcoming.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
                <div>
                  <p className="font-medium">{a.title}</p>
                  <p className="text-sm text-stone-500">{className(a.class_id)}</p>
                </div>
                <Badge tone={daysBetween(today, a.due_date!) <= 1 ? "amber" : "gray"}>{dueLabel(a.due_date!)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {overdue.length > 0 && (
        <Card>
          <H2>Still to hand in</H2>
          <ul className="divide-y divide-stone-100">
            {overdue.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
                <div>
                  <p className="font-medium">{a.title}</p>
                  <p className="text-sm text-stone-500">{className(a.class_id)}</p>
                </div>
                <Badge tone="red">{dueLabel(a.due_date!)}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {done.length > 0 && (
        <Card>
          <H2>Recently finished</H2>
          <ul className="space-y-2">
            {done.map((s) => (
              <li key={s.id}>
                <Link href={`/practice/${s.id}`} className="font-medium text-indigo-700 underline">{doneSets.find((x) => x.id === s.set_id)?.title ?? "Practice"}</Link>
                {s.summary?.text && <p className="text-sm text-stone-600">{s.summary.text}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

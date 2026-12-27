import Link from "next/link";
import { Card, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { addDays, localDate, prettyDate, prettyTime, weekday } from "@/lib/dates";
import { getLlmStatus } from "@/lib/llm";
import { assignedPractice } from "@/lib/practice/assign";
import { friendlyLlmMessage } from "@/lib/llm-errors";
import { studentPractice } from "@/lib/student/recommend";
import { studentWorkload, type StudentTask } from "@/lib/student/workload";
import { db, must } from "@/lib/supabase/admin";
import type { QuestionSetRow, SessionRow } from "@/lib/types";

const NOTICES: Record<string, string> = {
  unavailable: "That practice set isn't available any more. Here's what's ready now.",
  error: "Couldn't start that practice set. Try again.",
};
const link = "text-sm font-medium text-indigo-700 underline underline-offset-2";

/** One of the two buttons at the top of Today: lit, with a count, while there is something of that kind to do. */
function Shortcut({ href, label, count, unit }: { href: string; label: string; count: number; unit: string }) {
  const lit = count > 0;
  return (
    <Link href={href} data-lit={lit} className={`flex min-h-14 flex-col items-center justify-center rounded-xl px-3 py-2 text-center font-semibold ${lit ? "bg-indigo-600 text-white shadow-sm hover:bg-indigo-700" : "border border-stone-300 bg-white text-stone-500 hover:bg-stone-50"}`}>
      <span>{label}</span>
      {lit && <span className="text-xs font-medium text-indigo-100">{count} {unit}</span>}
    </Link>
  );
}

async function recentPractice(studentId: string) {
  const done = must(await db().from("sessions").select("id, set_id, summary").eq("student_id", studentId)
    .eq("state", "finished").order("finished_at", { ascending: false }).limit(3), "sessions") as Pick<SessionRow, "id" | "set_id" | "summary">[];
  if (!done.length) return [];
  const sets = must(await db().from("question_sets").select("id, title").in("id", done.map((d) => d.set_id)), "sets") as Pick<QuestionSetRow, "id" | "title">[];
  return done.map((s) => ({ ...s, title: sets.find((set) => set.id === s.set_id)?.title ?? "Practice" }));
}

function TaskRows({ tasks, showDate = false }: { tasks: StudentTask[]; showDate?: boolean }) {
  return (
    <ul className="divide-y divide-stone-100">
      {tasks.map((t) => (
        <li key={t.id}>
          <a href={t.href} className="flex items-center justify-between gap-3 py-2.5 hover:text-indigo-700">
            <div className="min-w-0">
              <p className="wrap-anywhere font-medium">{t.title}</p>
              <p className="text-sm text-stone-600">
                {[t.className, showDate || t.deadlineChanged ? t.dueLabel : t.assignment?.due_time && prettyTime(t.assignment.due_time)].filter(Boolean).join(" · ")}
              </p>
            </div>
            <span className="shrink-0 text-indigo-700"><span className="sr-only">{t.action}</span> →</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export default async function StudentHome({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const profile = await requirePage("student");
  const { notice } = await searchParams;
  const [work, status, done, assigned] = await Promise.all([
    studentWorkload(profile), getLlmStatus(), recentPractice(profile.id), assignedPractice(profile.id, localDate(profile.timezone)),
  ]);
  // Practice a parent assigned has its own button and page: it is not offered again as optional.
  const given = new Set(assigned.pending.map((a) => a.entry.set.id));
  const [practice] = (await studentPractice(profile.id, work)).filter((p) => !given.has(p.id));
  const startable = assigned.pending.filter((a) => a.startable).length;
  const { today, due, pending, catchUp, undated, next, summary, reason } = work;
  const tomorrow = addDays(today, 1);
  const monday = addDays(today, 8 - (weekday(today) || 7));
  const through = addDays(monday, 6);
  const days = new Map<string, StudentTask[]>();
  for (const t of due) {
    if (!t.date || t.date > through) continue;
    if (!days.has(t.date)) days.set(t.date, []);
    days.get(t.date)!.push(t);
  }
  const busy = [...days].find(([day, tasks]) => day > today && tasks.length >= 3);
  const later = [...days].map(([date, tasks]) => ({ date, tasks: tasks.filter((t) => t !== next) })).filter((g) => g.tasks.length);
  const behind = catchUp.filter((t) => t !== next);

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <h1 className="wrap-anywhere text-2xl font-bold tracking-tight">Hi {profile.display_name || "there"}</h1>
          <time dateTime={today} className="text-sm text-stone-600">{prettyDate(today)}</time>
        </div>
        <p className="mt-1 text-sm font-medium text-stone-700">
          {summary}
        </p>
        <p className={`mt-1 text-xs ${work.stale ? "text-amber-800" : "text-stone-500"}`}>{work.sync}</p>
      </div>

      <nav aria-label="To do" className="grid grid-cols-2 gap-3">
        <Shortcut href="/homework" label="Homework" count={due.length + catchUp.length} unit="to do" />
        <Shortcut href={startable ? "/practice/assigned" : "/practice"} label="Practice" count={startable} unit="assigned" />
      </nav>

      {work.reminders.length>0 && <Card><h2 className="font-semibold">Remember</h2>{work.reminders.map((r,i)=><p key={i} className="mt-1 text-sm">{r.title} · {work.classes.find(c=>c.id===r.classId)?.name} {r.date&&prettyDate(r.date)}</p>)}</Card>}
      {next ? (
        <Card className="ring-indigo-200">
          <p className="text-sm font-semibold text-indigo-700">{reason} · {next.dueLabel}</p>
          <h2 className="mt-1 wrap-anywhere text-xl font-bold tracking-tight">{next.title}</h2>
          <p className="mt-1 text-sm text-stone-600">{[next.className, next.progress].filter(Boolean).join(" · ")}</p>
          <a href={next.href} className="mt-4 block rounded-xl bg-indigo-600 px-4 py-3 text-center font-semibold text-white hover:bg-indigo-700">{next.action} →</a>
        </Card>
      ) : !pending.length && (
        <Card><p className="font-medium">{work.stale ? "No open homework in the last update." : "You’re caught up on tracked homework."}</p></Card>
      )}

      {behind.length > 0 && (
        <Card>
          <h2 className="font-semibold">Catch up</h2>
          <TaskRows tasks={behind.slice(0, 1)} showDate />
          {behind.length > 1 && <Link className={link} href={`/homework#task-${catchUp[0].id}`}>See all {catchUp.length} items</Link>}
        </Card>
      )}
      {pending.length > 0 && (
        <Card>
          <h2 className="font-semibold">Awaiting confirmation</h2>
          <p className="mt-1 text-sm text-stone-600">Check that your work reached your teacher.</p>
          <TaskRows tasks={pending.slice(0, 2)} />
          <Link href={`/homework#task-${pending[0].id}`} className={link}>Check status</Link>
        </Card>
      )}

      <Card>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">Coming up</h2>
          <Link href="/homework" className={link}>All homework</Link>
        </div>
        {busy && <p className="mt-2 text-sm text-amber-800">Busy day on {prettyDate(busy[0])}. Pick one thing to start early.</p>}
        {later.map(({ date: day, tasks }) => (
          <div key={day} className="mt-3">
            <h3 className="text-sm font-semibold text-indigo-800">
              {day === today ? "Also due today" : day === tomorrow ? "Tomorrow" : `${day >= monday ? "Next week · " : ""}${prettyDate(day)}`}
            </h3>
            <TaskRows tasks={tasks} />
          </div>
        ))}
        {!later.length && <p className="mt-2 text-sm text-stone-600">No other school deadlines through {prettyDate(through)}.</p>}
        {undated.length > 0 && <Link href={`/homework#task-${undated[0].id}`} className={link}>Worksheets without a deadline ({undated.length})</Link>}
      </Card>

      {work.win && <p className="text-sm font-medium text-emerald-800">{work.win}</p>}
      {notice && NOTICES[notice] && <Notice>{NOTICES[notice]}</Notice>}
      {status && <Notice tone="red">{friendlyLlmMessage(status.code, "student")}</Notice>}
      <Card>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">Optional practice</h2>
          <Link href="/practice" className={link}>All practice</Link>
        </div>
        {practice ? (
          <div className="mt-3">
            <p className="wrap-anywhere font-medium">{practice.title}</p>
            <p className="mb-2 text-sm text-stone-600">{practice.className} · {practice.reason}</p>
            <a href={practice.href} className={link}>{practice.active ? "Continue practice" : "Start practice"} →</a>
          </div>
        ) : <p className="mt-2 text-sm"><Link href="/lessons" className={link}>Choose a lesson</Link> to make practice.</p>}
        {done.length > 0 && (
          <details className="mt-3 border-t border-stone-100 pt-3">
            <summary className="cursor-pointer text-sm font-medium">Recently finished</summary>
            <ul className="mt-2 space-y-2">
              {done.map((s) => (
                <li key={s.id}>
                  <Link href={`/practice/${s.id}`} className={link}>{s.title}</Link>
                  {s.summary?.text && <p className="text-sm text-stone-600">{s.summary.text}</p>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
    </div>
  );
}

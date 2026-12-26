import { notices } from "@/lib/schoolwork/view";
import Link from "next/link";
import { Badge, Card, H2, Notice, btnPrimary, btnSecondary } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { news } from "@/lib/classroom/view";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { practicePreviews } from "@/lib/student/recommend";
import { classroomFreshness } from "@/lib/classroom/fresh";
import { parentHomework, parentStateLabel } from "@/lib/homework";
import { dueLabel, parentAssignments } from "@/lib/parent-assignments";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkChangeRow, ClassworkRow, ImportRow, Profile, QuestionRow, QuestionSetRow, SessionRow } from "@/lib/types";

/** Lines shown in "New in Classroom" before "and N more". */
const NEWS_SHOWN = 8;

export default async function ParentHome() {
  await requirePage("parent");
  const [students, classes, all, sets, failed, flagged, sync] = await Promise.all([
    db().from("profiles").select("*").eq("role", "student").limit(1),
    db().from("classes").select("*"),
    parentAssignments(),
    db().from("question_sets").select("*").neq("status", "retired").order("created_at", { ascending: false }).limit(40),
    db().from("imports").select("*").eq("status", "failed").order("created_at", { ascending: false }).limit(5),
    db().from("questions").select("*").eq("flagged", true).limit(10),
    classroomFreshness(),
  ]);
  const student = (must(students, "student") as Profile[])[0];
  const tz = student?.timezone ?? "America/New_York";
  const today = localDate(tz);
  const name = student?.display_name?.trim().split(/\s+/)[0];
  const lastCheck = sync.lastOk ? new Date(sync.lastOk.received_at) : null;
  const lastRead = lastCheck?.toLocaleString("en-US", {
    timeZone: tz, hour: "numeric", minute: "2-digit",
    ...(lastCheck && localDate(tz, lastCheck) !== today ? { month: "short", day: "numeric" } as const : {}),
  });
  const courses = must(classes, "classes") as ClassRow[];
  const className = (id: string) => courses.find((c) => c.id === id)?.name ?? "";
  const assignmentByPost = new Map(all.filter((a) => a.classwork_id).map((a) => [a.classwork_id, a.id]));
  const g = parentHomework(all, today);
  const practice = must(sets, "sets") as QuestionSetRow[];
  const review = practice.filter((s) => s.needs_parent_review && s.status !== "ready");
  const failures = must(failed, "imports") as ImportRow[];
  const flags = must(flagged, "questions") as QuestionRow[];
  const shownSets = practice.slice(0, 8);
  const [next, last, completed, changesResult] = await Promise.all([
    student ? practicePreviews(student, new Date(), { classes: courses, assignments: all, freshness: sync }) : [],
    student ? db().from("sessions").select("*").eq("student_id", student.id).order("started_at", { ascending: false }).limit(1) : null,
    student && shownSets.length ? db().from("sessions").select("set_id").eq("student_id", student.id).eq("state", "finished").in("set_id", shownSets.map((s) => s.id)) : null,
    db().from("classwork_changes").select("*").gte("day", addDays(today, -7)).order("created_at", { ascending: false }).limit(500),
  ]);
  const latest = last && (must(last, "latest practice") as SessionRow[])[0];
  const finished = new Set(completed ? (must(completed, "finished sessions") as Pick<SessionRow, "set_id">[]).map((s) => s.set_id) : []);
  const changes = must(changesResult, "classwork changes") as ClassworkChangeRow[];
  const changed = changes.length ? (must(await db().from("classwork").select("id, title").in("id", [...new Set(changes.map((c) => c.classwork_id))]), "changed classwork") as Pick<ClassworkRow, "id" | "title">[]) : [];
  const lines = news(changes, changed);
  const newsByClass = courses.map((c) => ({ cls: c, lines: lines.slice(0, NEWS_SHOWN).filter((l) => l.class_id === c.id) })).filter((g) => g.lines.length > 0).sort((a, b) => b.lines[0].at.localeCompare(a.lines[0].at));

  const {review:workReview}=await notices(today);
  const deadlines = [
    { label: "Missing or overdue", items: [...g.missing, ...g.olderMissing], tone: "red" },
    { label: "To confirm", items: g.confirm, tone: "indigo" },
    { label: "Due today", items: g.dueToday, tone: "amber" },
    { label: "Due tomorrow", items: g.dueTomorrow, tone: "gray" },
  ] as const;
  const setup = !sync.configured && !all.length && !practice.length && !latest;
  const link = "text-sm font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2 hover:decoration-indigo-700";

  return (
    <div className="space-y-4 break-words">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Today{name && ` for ${name}`}</h1>
        <p className="mt-1 text-sm text-stone-600">
          {prettyDate(today)}
          {lastRead && ` · Classroom last checked ${lastRead}`}
          {!sync.configured && !setup && <> · <Link href="/parent/settings#classroom" className="underline">Set up Classroom</Link></>}
        </p>
      </div>
      {workReview>0 && <Link className={link} href="/parent/classwork/review">Needs review ({workReview}) · Check teacher instructions</Link>}
      {(sync.stale || sync.last?.ok === false || !!sync.lastOk?.problems.length) && <Notice>Classroom updates are incomplete. This list may be out of date. <Link href="/parent/settings#classroom" className="underline">Check connection</Link></Notice>}
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {setup ? (
          <Card>
            <H2>Get started</H2>
            <p className="mb-4 text-sm text-stone-600">Paste an assignment or upload a photo. You can also set up regular updates from Google Classroom.</p>
            <div className="flex flex-wrap gap-2">
              <Link href="/parent/add" className={btnPrimary}>Add schoolwork</Link>
              <Link href="/parent/settings#classroom" className={btnSecondary}>Set up Classroom</Link>
            </div>
          </Card>
        ) : (
          <Card>
            <div className="divide-y divide-stone-200">
              {deadlines.filter(({ items }) => items.length).map(({ label, items, tone }) => (
                <section key={label} className="py-3 first:pt-0">
                  <h2 className="font-semibold">{label} <Badge tone={tone}>{items.length}</Badge></h2>
                  <ul className="space-y-2">
                    {items.slice(0, 2).map((a) => (
                      <li key={a.id} className="mt-2">
                        <Link href={`/parent/homework/${a.id}`} className={link}>{a.title}</Link>
                        <p className="text-sm text-stone-600">
                          {className(a.class_id)} · {a.due_date ? `${a.due_date < today ? "was due" : "due"} ${dueLabel(a)}` : "no due date"}
                          {(tone === "red" || tone === "indigo") && ` · ${parentStateLabel(a, today, name)}`}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {items.length > 2 && <Link className={link} href={`/parent/homework#${items[2].id}`}>See {items.length - 2} more</Link>}
                </section>
              ))}
            </div>
            {g.week.length > 0 && (
              <details className="py-3 text-sm">
                <summary className="cursor-pointer font-medium">Coming up through {prettyDate(addDays(today, 7))} <Badge>{g.week.length}</Badge></summary>
                <ul className="mt-2 space-y-2">
                  {g.week.map((a) => (
                    <li key={a.id}><Link href={`/parent/homework/${a.id}`} className={link}>{a.title}</Link>
                      <p className="text-stone-600">{className(a.class_id)} · due {dueLabel(a)}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {!g.week.length && !deadlines.some(({ items }) => items.length) && <p className="mb-2 text-sm">No missing work or deadlines in the next week on record.</p>}
            <Link href="/parent/homework" className={link}>View all homework{g.later.length > 0 && ` · ${g.later.length} further ahead`}</Link>
          </Card>
        )}

        <div className="space-y-4">
          {(latest || shownSets.length > 0 || next.length > 0) && (
            <Card>
              <H2>Practice</H2>
              {latest && (
                <div className="mb-3 text-sm">
                  <p className="font-medium">{practice.find((s) => s.id === latest.set_id)?.title ?? "Last session"} <Badge tone={latest.state === "finished" ? "green" : "gray"}>{latest.state === "finished" ? "Finished" : latest.state === "active" ? "In progress" : "Stopped"}</Badge> · {prettyDate(localDate(tz, new Date(latest.finished_at ?? latest.started_at)))}</p>
                  {latest.summary?.text && <p className="mt-1 text-stone-600">{latest.summary.text}</p>}
                </div>
              )}
              {next[0] && <p className="mb-2 text-sm">{next[0].active ? "To continue" : "Up next"} · <Link className={link} href={`/parent/sets/${next[0].id}`}>Preview {next[0].title}</Link></p>}
              <Link className={link} href="/parent/progress">View progress</Link>
              {shownSets.length > 0 && (
                <details className="mt-3 border-t border-stone-200 pt-3 text-sm">
                  <summary className="cursor-pointer font-medium">Recent practice sets</summary>
                  <ul className="divide-y divide-stone-100">
                    {shownSets.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <Link href={`/parent/sets/${s.id}`} className={link}>{s.title}</Link>
                        <Badge tone={finished.has(s.id) ? "green" : "gray"}>{finished.has(s.id) ? "Practice finished" : s.status === "ready" ? "Ready" : s.needs_parent_review ? "Needs review" : "Being written"}</Badge>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          )}

          {(review.length > 0 || failures.length > 0 || flags.length > 0) && (
            <Card>
              <H2>Needs your attention</H2>
              <ul className="space-y-2 text-sm">
                {review.map((s) => (
                  <li key={s.id}><Badge tone="amber">review</Badge> <Link className="font-medium text-indigo-700 underline" href={`/parent/sets/${s.id}`}>{s.title}</Link> <span className="text-stone-600">{s.review_note}</span></li>
                ))}
                {flags.map((q) => (
                  <li key={q.id}><Badge tone="amber">flagged</Badge> <Link className="font-medium text-indigo-700 underline" href={`/parent/sets/${q.set_id}`}>A question was reported as wrong</Link> <span className="text-stone-600">{q.flag_note}</span></li>
                ))}
                {failures.map((f) => (
                  <li key={f.id}><Badge tone="red">import failed</Badge> {f.import_date} · <span className="text-stone-600">{f.error}</span> <Link className="underline" href={`/parent/add?imports=${f.id}`}>See import</Link></li>
                ))}
              </ul>
            </Card>
          )}

        </div>
      </div>

      {lines.length > 0 && (
        <Card>
          <details>
            <summary className="mb-2 cursor-pointer font-semibold">New in Classroom <Badge tone="indigo">{lines.length}</Badge></summary>
            <div className="space-y-3">
              {newsByClass.map(({ cls, lines: mine }) => (
                <div key={cls.id}>
                  <p className="text-sm font-medium"><Link href={`/parent/classwork?class=${cls.id}&tab=days`} className="underline decoration-stone-300">{cls.name}</Link></p>
                  <ul className="ml-5 list-disc text-sm text-stone-700">
                    {mine.map((l) => <li key={`${l.classwork_id}-${l.text}`}>
                      {assignmentByPost.has(l.classwork_id) ? <Link className={link} href={`/parent/homework/${assignmentByPost.get(l.classwork_id)}`}>{l.title}</Link> : l.title}{" "}
                      <span className="text-stone-500">· {l.text}</span></li>)}
                  </ul>
                </div>
              ))}
              <p className="text-sm">
                {lines.length > NEWS_SHOWN && <span className="text-stone-600">and {lines.length - NEWS_SHOWN} more. </span>}
                <Link className="text-indigo-700 underline" href="/parent/classwork?tab=days">See it in Classwork</Link>
              </p>
            </div>
          </details>
        </Card>
      )}
    </div>
  );
}

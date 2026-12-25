import Link from "next/link";
import { Badge, Card, Empty, H2, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { news } from "@/lib/classroom/view";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { homeworkState, isClosed, isOpen, stateLabel } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkChangeRow, ClassworkRow, ImportRow, Profile, QuestionRow, QuestionSetRow, SessionRow } from "@/lib/types";

/** Lines shown in "New in Classroom" before "and N more". */
const NEWS_SHOWN = 8;

export default async function ParentHome() {
  const profile = await requirePage("parent");
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const today = localDate(students[0]?.timezone ?? profile.timezone);
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const active = classes.filter((c) => c.active);
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  // Still to do: what is turned in, graded, marked done or not needed drops off.
  const due = (must(await db().from("assignments").select("*").gte("due_date", today).lte("due_date", addDays(today, 7)).order("due_date"), "due") as AssignmentRow[]).filter((a) => active.some((c) => c.id === a.class_id) && isOpen(a, today));
  const sets = must(await db().from("question_sets").select("*").neq("status", "retired").order("created_at", { ascending: false }).limit(40), "sets") as QuestionSetRow[];
  const review = sets.filter((s) => s.needs_parent_review && s.status !== "ready");
  const failed = must(await db().from("imports").select("*").eq("status", "failed").order("created_at", { ascending: false }).limit(5), "failed") as ImportRow[];
  const flagged = must(await db().from("questions").select("*").eq("flagged", true).limit(10), "flagged") as QuestionRow[];
  const sessions = must(await db().from("sessions").select("*").order("started_at", { ascending: false }).limit(5), "sessions") as SessionRow[];
  const setTitle = (id: string) => sets.find((s) => s.id === id)?.title ?? "Practice";

  // A set is done with once it was practised to the end or its homework is closed.
  const shownSets = sets.slice(0, 8);
  const finished = shownSets.length ? new Set((must(await db().from("sessions").select("set_id").eq("state", "finished").in("set_id", shownSets.map((s) => s.id)), "finished sessions") as Pick<SessionRow, "set_id">[]).map((s) => s.set_id)) : new Set<string>();
  const setWork = shownSets.some((s) => s.assignment_id) ? (must(await db().from("assignments").select("*").in("id", shownSets.flatMap((s) => (s.assignment_id ? [s.assignment_id] : []))), "set homework") as AssignmentRow[]) : [];
  const setDone = (s: QuestionSetRow) => {
    const a = setWork.find((w) => w.id === s.assignment_id);
    return finished.has(s.id) || (a !== undefined && isClosed(a, today));
  };

  const changes = must(await db().from("classwork_changes").select("*").gte("day", addDays(today, -7)).order("created_at", { ascending: false }).limit(500), "classwork changes") as ClassworkChangeRow[];
  const changed = changes.length ? (must(await db().from("classwork").select("id, title").in("id", [...new Set(changes.map((c) => c.classwork_id))]), "changed classwork") as Pick<ClassworkRow, "id" | "title">[]) : [];
  const lines = news(changes, changed);
  const newsByClass = classes.map((c) => ({ cls: c, lines: lines.slice(0, NEWS_SHOWN).filter((l) => l.class_id === c.id) })).filter((g) => g.lines.length > 0).sort((a, b) => b.lines[0].at.localeCompare(a.lines[0].at));

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
      {classes.length === 0 && <Notice>Nothing here yet. Start on the <Link className="underline" href="/parent/add">Add</Link> page, or set up a source under <Link className="underline" href="/parent/settings">Settings</Link> and press Run now.</Notice>}

      {(review.length > 0 || failed.length > 0 || flagged.length > 0) && (
        <Card>
          <H2>Needs your attention</H2>
          <ul className="space-y-2 text-sm">
            {review.map((s) => (
              <li key={s.id}><Badge tone="amber">review</Badge> <Link className="font-medium text-indigo-700 underline" href={`/parent/sets/${s.id}`}>{s.title}</Link> <span className="text-stone-600">{s.review_note}</span></li>
            ))}
            {flagged.map((q) => (
              <li key={q.id}><Badge tone="amber">flagged</Badge> <Link className="font-medium text-indigo-700 underline" href={`/parent/sets/${q.set_id}`}>A question was reported as wrong</Link> <span className="text-stone-600">{q.flag_note}</span></li>
            ))}
            {failed.map((f) => (
              <li key={f.id}><Badge tone="red">import failed</Badge> {f.import_date} · <span className="text-stone-600">{f.error}</span> <Link className="underline" href="/parent/add">See imports</Link></li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <H2>New in Classroom {lines.length > 0 && <Badge tone="indigo">{lines.length}</Badge>}</H2>
        {lines.length === 0 ? <Empty>Nothing new was posted or changed in the last 7 days.</Empty> : (
          <div className="space-y-3">
            {newsByClass.map(({ cls, lines: mine }) => (
              <div key={cls.id}>
                <p className="text-sm font-medium"><Link href={`/parent/classwork?class=${cls.id}&tab=days`} className="underline decoration-stone-300">{cls.name}</Link></p>
                <ul className="ml-5 list-disc text-sm text-stone-700">
                  {mine.map((l) => <li key={`${l.classwork_id}-${l.text}`}>{l.title} <span className="text-stone-500">· {l.text}</span></li>)}
                </ul>
              </div>
            ))}
            <p className="text-sm">
              {lines.length > NEWS_SHOWN && <span className="text-stone-600">and {lines.length - NEWS_SHOWN} more. </span>}
              <Link className="text-indigo-700 underline" href="/parent/classwork?tab=days">See it in Classwork</Link>
            </p>
          </div>
        )}
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card>
          <H2>Due in the next week</H2>
          {due.length === 0 ? <Empty>Nothing left to do that is due this week.</Empty> : (
            <ul className="divide-y divide-stone-100">
              {due.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 py-2">
                  <div><p className="font-medium">{a.title}</p><p className="text-sm text-stone-500">{className(a.class_id)} · {a.type}{homeworkState(a, today) === "says_done" ? ` · ${stateLabel("says_done", students[0]?.display_name)}` : ""}</p></div>
                  <Badge tone={a.status === "missing" ? "red" : "gray"}>{prettyDate(a.due_date!)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <H2>Practice sets</H2>
          {sets.length === 0 ? <Empty>No sets yet. They are written on the daily run for work due within a week.</Empty> : (
            <ul className="divide-y divide-stone-100">
              {shownSets.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/parent/sets/${s.id}`} className="text-indigo-700 underline">{s.title}</Link>
                  {setDone(s)
                    ? <Badge>done</Badge>
                    : <Badge tone={s.status === "ready" ? "green" : s.needs_parent_review ? "amber" : "gray"}>{s.status === "ready" ? "ready" : s.needs_parent_review ? "needs review" : "being written"}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <H2>Recent practice</H2>
        {sessions.length === 0 ? <Empty>No practice sessions yet.</Empty> : (
          <ul className="space-y-3">
            {sessions.map((s) => (
              <li key={s.id}>
                <p className="font-medium">{setTitle(s.set_id)} <Badge tone={s.state === "finished" ? "green" : "gray"}>{s.state === "finished" ? "finished" : s.state === "active" ? "in progress" : "stopped"}</Badge></p>
                {s.summary?.text && <p className="text-sm text-stone-600">{s.summary.text}</p>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm"><Link className="text-indigo-700 underline" href="/parent/progress">Full progress</Link></p>
      </Card>
    </div>
  );
}

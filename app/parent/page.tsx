import Link from "next/link";
import { Badge, Card, Empty, H2, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ImportRow, QuestionRow, QuestionSetRow, SessionRow } from "@/lib/types";

export default async function ParentHome() {
  const profile = await requirePage("parent");
  const today = localDate(profile.timezone);
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const active = classes.filter((c) => c.active);
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const due = (must(await db().from("assignments").select("*").gte("due_date", today).lte("due_date", addDays(today, 7)).order("due_date"), "due") as AssignmentRow[]).filter((a) => active.some((c) => c.id === a.class_id));
  const sets = must(await db().from("question_sets").select("*").neq("status", "retired").order("created_at", { ascending: false }).limit(40), "sets") as QuestionSetRow[];
  const review = sets.filter((s) => s.needs_parent_review && s.status !== "ready");
  const failed = must(await db().from("imports").select("*").eq("status", "failed").order("created_at", { ascending: false }).limit(5), "failed") as ImportRow[];
  const flagged = must(await db().from("questions").select("*").eq("flagged", true).limit(10), "flagged") as QuestionRow[];
  const sessions = must(await db().from("sessions").select("*").order("started_at", { ascending: false }).limit(5), "sessions") as SessionRow[];
  const setTitle = (id: string) => sets.find((s) => s.id === id)?.title ?? "Practice";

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

      <div className="grid gap-5 md:grid-cols-2">
        <Card>
          <H2>Due in the next week</H2>
          {due.length === 0 ? <Empty>Nothing due.</Empty> : (
            <ul className="divide-y divide-stone-100">
              {due.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 py-2">
                  <div><p className="font-medium">{a.title}</p><p className="text-sm text-stone-500">{className(a.class_id)} · {a.type}</p></div>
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
              {sets.slice(0, 8).map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                  <Link href={`/parent/sets/${s.id}`} className="text-indigo-700 underline">{s.title}</Link>
                  <Badge tone={s.status === "ready" ? "green" : s.needs_parent_review ? "amber" : "gray"}>{s.status === "ready" ? "ready" : s.needs_parent_review ? "needs review" : "being written"}</Badge>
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

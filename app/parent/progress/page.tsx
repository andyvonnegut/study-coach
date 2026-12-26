import Link from "next/link";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { localDate, prettyDate } from "@/lib/dates";
import { parentProgress } from "@/lib/parent-progress";
import { db, must } from "@/lib/supabase/admin";
import type { Profile } from "@/lib/types";

const link = "font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2 hover:decoration-indigo-700";

async function recentAnswers(studentId: string) {
  const answers = must(await db().from("attempts").select("id, question_id, response_text, verdict, scratch, created_at")
    .eq("student_id", studentId).order("created_at", { ascending: false }).limit(25), "answers");
  if (!answers.length) return [];
  const prompts = must(await db().from("questions").select("id, prompt").in("id", [...new Set(answers.map((a) => a.question_id))]), "questions");
  return answers.map((a) => ({ ...a, prompt: prompts.find((q) => q.id === a.question_id)?.prompt }));
}

export default async function ProgressPage() {
  await requirePage("parent");
  const student = (must(await db().from("profiles").select("id, timezone").eq("role", "student").limit(1), "student") as Pick<Profile, "id" | "timezone">[])[0];
  const heading = <h1 className="text-2xl font-bold tracking-tight">Progress</h1>;
  if (!student) return <div className="space-y-4">{heading}<Card><Empty>Practice will appear here once the student signs in and starts a session.</Empty></Card></div>;
  const [p, answers] = await Promise.all([parentProgress(student, localDate(student.timezone), true), recentAnswers(student.id)]);
  const sessionList = (items: typeof p.recent) => (
    <ul className="divide-y divide-stone-100">
      {items.map((s) => (
        <li key={s.id} className="space-y-1 py-3 text-sm first:pt-0">
          <p className="flex flex-wrap items-center gap-2">
            <Link href={`/parent/sets/${s.setId}`} className={link}>{s.title}</Link>
            <Badge tone={s.state === "finished" ? "green" : "gray"}>{s.state === "finished" ? "Finished" : s.state === "active" ? "In progress" : "Stopped"}</Badge>
            <span className="text-stone-600">{s.date}</span>
          </p>
          {s.summary && <p>{s.summary}</p>}
          <p className="text-stone-600">{s.evidence}</p>
          {!!s.review.length && <p><strong>Review</strong> · {s.review.join(", ")}</p>}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      {heading}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <H2>Last 7 days</H2>
          <p className="text-sm text-stone-600">{p.dates} · {p.sessions.length} finished {p.sessions.length === 1 ? "session" : "sessions"}</p>
          <p className="mt-2 font-medium">{p.totals}</p>
          {p.win && <div className="mt-3 text-sm"><Badge tone="green">A win</Badge> {p.win}</div>}
        </Card>
        <Card>
          <H2>Try together</H2>
          <p className="text-sm">{p.suggestion}</p>
          <p className="my-3 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-950">“{p.prompt}”</p>
          {p.next && <p className="text-sm">{p.next.active ? "To continue" : "Up next"} · <Link className={link} href={`/parent/sets/${p.next.id}`}>Preview {p.next.title}</Link></p>}
        </Card>
      </div>

      {!!p.recent.length && (
        <Card>
          <H2>Recent sessions</H2>
          {sessionList(p.recent.slice(0, 3))}
          {p.recent.length > 3 && (
            <details>
              <summary className="mb-3 cursor-pointer text-sm font-medium">Earlier sessions ({p.recent.length - 3})</summary>
              {sessionList(p.recent.slice(3))}
            </details>
          )}
        </Card>
      )}

      {!!p.sessions.length && (
        <Card>
          <H2>Skills in finished sessions</H2>
          {!p.skills.length ? <Empty>No individual skills recorded for this week’s completed questions.</Empty> : (
            <>
              <p className="text-sm text-stone-600">{p.comparisonNote} The previous period was {p.previousDates}.</p>
              <ul className="mt-2 divide-y divide-stone-100 text-sm">
                {p.skills.map((s) => (
                  <li key={s.id} className="py-2">
                    <h3 className="font-semibold">{s.label}</h3>
                    <p>{s.evidence}</p>
                    {s.comparison && <p className="text-stone-600">{s.comparison}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {p.mistakes.length > 0 && <>
            <h3 className="mt-3 text-sm font-semibold">Seen on more than one question</h3>
            <ul className="ml-5 list-disc text-sm">{p.mistakes.map((m) => <li key={m}>{m}</li>)}</ul>
          </>}
        </Card>
      )}

      {!!answers.length && (
        <Card>
          <details>
            <summary className="cursor-pointer font-semibold">Recent answers and scratch work</summary>
            <ul className="divide-y divide-stone-100">
              {answers.map((a) => (
                <li key={a.id} className="space-y-1 py-3 text-sm">
                  <p><Badge tone={a.verdict === "correct" ? "green" : "gray"}>{a.verdict}</Badge> {prettyDate(localDate(student.timezone, new Date(a.created_at)))}</p>
                  <p>{a.prompt}</p>
                  <p><span className="text-stone-600">Answer</span> · {a.response_text || "(none typed)"}</p>
                  {a.scratch && <details><summary className="cursor-pointer text-stone-600">Scratch pad</summary>
                    <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-stone-100 px-3 py-2 font-mono text-xs text-stone-800">{a.scratch}</pre>
                  </details>}
                </li>
              ))}
            </ul>
          </details>
        </Card>
      )}
    </div>
  );
}

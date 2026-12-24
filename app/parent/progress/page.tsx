import Link from "next/link";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { listClasses } from "@/lib/ingest";
import { classPerformance } from "@/lib/mastery";
import { db, must } from "@/lib/supabase/admin";
import type { Profile, QuestionSetRow, SessionRow } from "@/lib/types";

export default async function ProgressPage() {
  await requirePage("parent");
  const student = (must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[])[0] ?? null;
  const classes = (await listClasses()).filter((c) => c.active);
  const perf = await Promise.all(classes.map(async (c) => ({ cls: c, p: await classPerformance(c.id, student?.id ?? null, null) })));
  const sessions = student ? (must(await db().from("sessions").select("*").eq("student_id", student.id).order("started_at", { ascending: false }).limit(20), "sessions") as SessionRow[]) : [];
  const sets = sessions.length ? (must(await db().from("question_sets").select("*").in("id", [...new Set(sessions.map((s) => s.set_id))]), "sets") as QuestionSetRow[]) : [];
  const attempts = student
    ? (must(await db().from("attempts").select("id, question_id, response_text, verdict, scratch, created_at").eq("student_id", student.id).order("created_at", { ascending: false }).limit(25), "attempts") as { id: string; question_id: string; response_text: string | null; verdict: string; scratch: string | null; created_at: string }[])
    : [];
  const prompts = attempts.length ? (must(await db().from("questions").select("id, prompt").in("id", [...new Set(attempts.map((a) => a.question_id))]), "questions") as { id: string; prompt: string }[]) : [];
  const practiced = perf.filter(({ p }) => p.skills.some((s) => s.mastery));

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Progress</h1>
      {!student && <Card><Empty>The student hasn&apos;t signed in yet, so there is no practice to show.</Empty></Card>}

      {practiced.length === 0 && student && <Card><Empty>No practice recorded yet.</Empty></Card>}
      {practiced.map(({ cls, p }) => (
        <Card key={cls.id}>
          <H2>{cls.name}</H2>
          <table className="w-full text-sm">
            <caption className="sr-only">Mastery by skill for {cls.name}</caption>
            <thead><tr className="text-left text-stone-500"><th scope="col" className="pb-1 font-medium">Skill</th><th scope="col" className="pb-1 font-medium">Mastery</th><th scope="col" className="pb-1 text-right font-medium">Tries</th></tr></thead>
            <tbody>
              {p.skills.filter((s) => s.mastery).sort((a, b) => a.mastery!.score - b.mastery!.score).map((s) => {
                const pct = Math.round(s.mastery!.score * 100);
                return (
                  <tr key={s.id} className="border-t border-stone-100">
                    <th scope="row" className="py-2 pr-3 text-left font-normal">{s.name}</th>
                    <td className="w-1/2 py-2">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-stone-200"><div className={`h-full rounded-full ${pct < 50 ? "bg-amber-500" : pct < 75 ? "bg-indigo-500" : "bg-emerald-600"}`} style={{ width: `${pct}%` }} /></div>
                        <span className="w-10 text-right tabular-nums">{pct}%</span>
                      </div>
                    </td>
                    <td className="py-2 text-right tabular-nums">{s.mastery!.attempts}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {p.misconceptions.length > 0 && (
            <div className="mt-4">
              <h3 className="text-sm font-semibold">Mistakes that keep coming up</h3>
              <ul className="ml-5 mt-1 list-disc text-sm">{p.misconceptions.slice(0, 6).map((m) => <li key={m.text}>{m.text} <span className="text-stone-500">×{m.count}</span></li>)}</ul>
            </div>
          )}
        </Card>
      ))}

      <Card>
        <H2>Recent answers</H2>
        {attempts.length === 0 ? <Empty>No answers yet.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {attempts.map((a) => (
              <li key={a.id} className="space-y-1 py-3 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <Badge tone={a.verdict === "correct" ? "green" : "gray"}>{a.verdict}</Badge>
                  <span className="text-stone-500">{a.created_at.slice(0, 10)}</span>
                  <span className="min-w-0 flex-1 truncate text-stone-700">{prompts.find((q) => q.id === a.question_id)?.prompt ?? ""}</span>
                </p>
                <p><span className="text-stone-500">Answer:</span> {a.response_text || "(none typed)"}</p>
                {a.scratch && (
                  <div>
                    <p className="text-stone-500">Scratch pad:</p>
                    <pre className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-stone-100 px-3 py-2 font-mono text-xs text-stone-800">{a.scratch}</pre>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <H2>Sessions</H2>
        {sessions.length === 0 ? <Empty>No sessions yet.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {sessions.map((s) => {
              const set = sets.find((x) => x.id === s.set_id);
              const results = Object.values(s.progress ?? {});
              const firstTry = results.filter((r) => r.first_try_correct).length;
              return (
                <li key={s.id} className="py-3">
                  <p className="flex flex-wrap items-center gap-2">
                    <Link href={`/parent/sets/${s.set_id}`} className="font-medium text-indigo-700 underline">{set?.title ?? "Practice"}</Link>
                    <Badge tone={s.state === "finished" ? "green" : "gray"}>{s.state === "finished" ? "finished" : s.state === "active" ? "in progress" : "stopped"}</Badge>
                    <span className="text-sm text-stone-500">{s.started_at.slice(0, 10)} · {results.filter((r) => r.outcome === "correct").length} right ({firstTry} first try) · {results.filter((r) => r.outcome === "skipped").length} skipped</span>
                  </p>
                  {s.summary && (
                    <div className="mt-1 text-sm text-stone-700">
                      <p>{s.summary.text}</p>
                      {s.summary.review.length > 0 && <p><span className="font-medium">To review:</span> {s.summary.review.join("; ")}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

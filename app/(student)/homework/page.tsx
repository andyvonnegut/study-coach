import Link from "next/link";
import { WorkFeedback } from "@/components/coach/Feedback";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { catchUpList } from "@/lib/catchup";
import { feedbackSince, latestFeedback } from "@/lib/coach/feedback";
import { openSheets, readySheets } from "@/lib/coach/sheets";
import { requirePage } from "@/lib/auth";
import { addDays, daysBetween, localDate, prettyDate } from "@/lib/dates";
import { groupHomework, homeworkState } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkRow } from "@/lib/types";
import { tickHomework } from "./actions";

export default async function StudentHomework() {
  const profile = await requirePage("student");
  const today = localDate(profile.timezone);
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const all = must(await db().from("assignments").select("*"), "assignments") as AssignmentRow[];
  const { todo: open, missing, closed } = groupHomework(all, today);
  // What Study Coach made of the work he has attached in Classroom, while there is still time to improve it.
  const linked = [...open, ...missing].map((a) => a.classwork_id).filter((id): id is string => Boolean(id));
  const feedback = await latestFeedback(linked);
  // Google Doc worksheets whose questions can be answered here.
  const sheets = await readySheets(linked);
  // TEMPORARY (lib/catchup.ts): older work Classroom still shows as not handed in, that is not already listed below.
  const older = (await catchUpList()).filter((c) => !linked.includes(c.classworkId));
  // Worksheets and feedback on classwork that is not in the lists below: work with no due date, and work already marked done.
  const listed = new Set([...linked, ...older.map((c) => c.classworkId)]);
  const moreSheets = (await openSheets()).filter((s) => !listed.has(s.item.id));
  const moreWork = [...new Map(moreSheets.map((s) => [s.item.id, s.item])).values()];
  const recent = (await feedbackSince(`${addDays(today, -21)}T00:00:00Z`)).filter((f) => !linked.includes(f.classwork_id));
  const recentItems = recent.length ? (must(await db().from("classwork").select("id, title, class_id, due_date, classroom_status, source_url").in("id", recent.map((f) => f.classwork_id)), "classwork") as Pick<ClassworkRow, "id" | "title" | "class_id" | "due_date" | "classroom_status" | "source_url">[]) : [];
  // Homework has a date to hand it in by; notes and classwork without one are under Lessons.
  const todo = open.filter((a) => a.due_date);
  const due = (a: AssignmentRow) => {
    if (!a.due_date) return "no due date";
    const n = daysBetween(today, a.due_date);
    return n === 0 ? "due today" : n === 1 ? "due tomorrow" : n < 0 ? `was due ${prettyDate(a.due_date)}` : `due ${prettyDate(a.due_date)}`;
  };

  const Row = ({ a }: { a: AssignmentRow }) => {
    const ticked = homeworkState(a, today) === "says_done";
    const fb = a.classwork_id ? feedback.get(a.classwork_id) : undefined;
    const here = (a.classwork_id ? sheets.get(a.classwork_id) : undefined) ?? [];
    return (
      <li className="flex items-start justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="font-medium">{a.source_url ? <a href={a.source_url} target="_blank" rel="noreferrer" className="underline decoration-stone-300">{a.title}</a> : a.title}</p>
          <p className="text-sm text-stone-500">{className(a.class_id)} · {due(a)}</p>
          {here.length > 0 && (
            <p className="mt-1 flex flex-wrap gap-2">
              {here.map((s) => (
                <Link key={s.id} href={`/homework/work/${s.id}`} className="inline-flex rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700">{here.length === 1 ? "Work on it here" : `Work on it here: ${s.title}`}</Link>
              ))}
            </p>
          )}
          {ticked && <p className="mt-0.5 text-sm text-indigo-700">You said it&apos;s done. It shows as done once Classroom has it turned in.</p>}
          {fb && <WorkFeedback fb={fb} timezone={profile.timezone} />}
        </div>
        <form action={tickHomework} className="shrink-0">
          <input type="hidden" name="id" value={a.id} />
          <input type="hidden" name="done" value={ticked ? "0" : "1"} />
          <button className={`rounded-lg border px-3 py-2 text-sm font-medium ${ticked ? "border-stone-300 text-stone-600" : "border-indigo-600 text-indigo-700"}`}>{ticked ? "Undo" : "I did this"}</button>
        </form>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Homework</h1>
        <Link href="/" className="text-sm text-indigo-700 underline">Back to practice</Link>
      </div>
      <p className="text-sm text-stone-600">Class notes and slides are under <Link href="/lessons" className="underline">Lessons</Link>.</p>
      <Card>
        <H2>To do <Badge>{todo.length}</Badge></H2>
        {todo.length === 0 ? <Empty>Nothing to do right now.</Empty> : <ul className="divide-y divide-stone-100">{todo.map((a) => <Row key={a.id} a={a} />)}</ul>}
      </Card>
      {missing.length > 0 && (
        <Card>
          <H2>Missing <Badge tone="red">{missing.length}</Badge></H2>
          <p className="mb-1 text-sm text-stone-600">Classroom shows these as not handed in. Some old ones may not be needed any more: ask a parent or your teacher.</p>
          <ul className="divide-y divide-stone-100">{missing.map((a) => <Row key={a.id} a={a} />)}</ul>
        </Card>
      )}
      {moreWork.length > 0 && (
        <Card>
          <H2>Classwork you can do here <Badge>{moreWork.length}</Badge></H2>
          <p className="mb-1 text-sm text-stone-600">These have no due date in Classroom, so they are not in the lists above. Classroom still shows them as not handed in.</p>
          <ul className="divide-y divide-stone-100">
            {moreWork.map((item) => {
              const mine = moreSheets.filter((s) => s.item.id === item.id);
              return (
                <li key={item.id} className="py-3">
                  <p className="font-medium">{item.source_url ? <a href={item.source_url} target="_blank" rel="noreferrer" className="underline decoration-stone-300">{item.title}</a> : item.title}</p>
                  <p className="text-sm text-stone-500">{className(item.class_id)}{item.due_date ? ` · due ${prettyDate(item.due_date)}` : ""}</p>
                  <p className="mt-1 flex flex-wrap gap-2">
                    {mine.map(({ sheet }) => (
                      <Link key={sheet.id} href={`/homework/work/${sheet.id}`} className="inline-flex rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700">{mine.length === 1 ? "Work on it here" : `Work on it here: ${sheet.title}`}</Link>
                    ))}
                  </p>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {recent.length > 0 && (
        <Card>
          <H2>Feedback on your work <Badge>{recent.length}</Badge></H2>
          <p className="mb-1 text-sm text-stone-600">What Study Coach made of work you attached in Classroom in the last three weeks, before your teacher grades it.</p>
          <ul className="divide-y divide-stone-100">
            {recent.map((f) => {
              const item = recentItems.find((i) => i.id === f.classwork_id);
              if (!item) return null;
              return (
                <li key={f.id} className="py-3">
                  <p className="font-medium">{item.source_url ? <a href={item.source_url} target="_blank" rel="noreferrer" className="underline decoration-stone-300">{item.title}</a> : item.title}</p>
                  <p className="text-sm text-stone-500">{[className(item.class_id), item.due_date ? `due ${prettyDate(item.due_date)}` : "", item.classroom_status ?? ""].filter(Boolean).join(" · ")}</p>
                  <WorkFeedback fb={f} timezone={profile.timezone} />
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {older.length > 0 && (
        <Card>
          <H2>Older work to finish <Badge tone="red">{older.length}</Badge></H2>
          <p className="mb-1 text-sm text-stone-600">Classroom still shows these as not handed in. Open each one, finish it and press Turn in.</p>
          <ul className="divide-y divide-stone-100">
            {older.map((c) => (
              <li key={c.classworkId} className="py-3">
                <p className="font-medium">{c.url ? <a href={c.url} target="_blank" rel="noreferrer" className="underline decoration-stone-300">{c.title}</a> : c.title}</p>
                <p className="text-sm text-stone-500">{c.className} · was due {c.due}{c.hasWork ? " · your work is attached" : ""}</p>
                {c.work.length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-2">
                    {c.work.map((w) => (
                      <a key={w.url} href={w.url} className="inline-flex rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700">{c.work.length === 1 ? "Work on it here" : `Work on it here: ${w.title}`}</a>
                    ))}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {closed.length > 0 && (
        <Card>
          <details>
            <summary className="cursor-pointer font-semibold">Done ({closed.length})</summary>
            <ul className="mt-2 divide-y divide-stone-100">
              {closed.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div><p>{a.title}</p><p className="text-sm text-stone-500">{className(a.class_id)}</p></div>
                  <Badge tone={homeworkState(a, today) === "done" ? "green" : "gray"}>{homeworkState(a, today) === "done" ? a.classroom_status ?? "Done" : "Not needed"}</Badge>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      )}
    </div>
  );
}

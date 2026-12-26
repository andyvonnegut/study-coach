import { schoolworkIndex } from "@/lib/schoolwork/view";
import { Evidence } from "@/components/classwork/Evidence";
import Link from "next/link";
import { WorkFeedback } from "@/components/coach/Feedback";
import { Badge, Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { feedbackSince, latestFeedback } from "@/lib/coach/feedback";
import { addDays } from "@/lib/dates";
import { startingPoint } from "@/lib/student/guidance";
import { studentWorkload, type StudentTask } from "@/lib/student/workload";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkRow } from "@/lib/types";
import { tickHomework } from "./actions";

const link = "text-sm font-medium text-indigo-700 underline";
const primary = "rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700";
const secondary = "rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700";

export default async function StudentHomework() {
  const profile = await requirePage("student");
  const { today, classes, due, catchUp, pending, closed, undated, win, stale, sync } = await studentWorkload(profile);
  const index=await schoolworkIndex();
  const linked = [...due, ...catchUp, ...pending, ...undated].flatMap((a) => a.classworkId ? [a.classworkId] : []);
  const [feedback, recentFeedback, sets] = await Promise.all([
    latestFeedback(linked),
    feedbackSince(`${addDays(today, -21)}T00:00:00Z`),
    db().from("question_sets").select("id, assignment_id").eq("status", "ready").not("assignment_id", "is", null).order("created_at"),
  ]);
  const practice = new Map((must(sets, "related practice") as { id: string; assignment_id: string }[])
    .map((s) => [s.assignment_id, s.id]));
  const recent = recentFeedback.filter((f) => !linked.includes(f.classwork_id));
  const recentItems = recent.length ? (must(await db().from("classwork").select("id, title, class_id, source_url").in("id", recent.map((f) => f.classwork_id)), "classwork") as Pick<ClassworkRow, "id" | "title" | "class_id" | "source_url">[]) : [];
  const now = due.filter((t) => t.date === today);
  const later = due.slice(now.length);
  const [first, ...rest] = catchUp;

  function row(t: StudentTask, check = false) {
    const a = t.assignment;
    const fb = t.classworkId ? feedback.get(t.classworkId) : undefined;
    const mark = check ? "Undo" : t.classroom ? "I turned it in" : "Finished on paper";
    return (
      <li key={t.id} id={`task-${t.id}`} className="scroll-mt-4 py-3 first:pt-0 last:pb-0">
        <p className="wrap-anywhere font-semibold">{t.title}</p>
        <p className="text-sm text-stone-600">{t.className} · {t.dueLabel}</p>
        {check ? (
          <p className="mt-1 text-sm text-indigo-800">
            {a?.parent_mark === "done" ? "Marked done at home. Check whether Classroom still needs it." :
              !t.classroom ? "You marked this finished on paper. A parent can confirm it." :
              a?.status === "missing" ? "You marked this turned in. Classroom last showed it as missing." :
              "You marked this turned in. Waiting for Classroom to confirm."}
          </p>
        ) : t.progress && <p className="mt-1 text-sm font-medium text-indigo-800">{t.progress}</p>}
        {a?.schoolwork && <>
          <p className="mt-1 text-xs font-semibold text-indigo-700">{a.schoolwork.kind==="assessment"?"Assessment":a.schoolwork.mode==="paper"?"On paper":"From your teacher"}</p>
          {a.schoolwork.requirements.map(r=><label key={r} className="mt-1 flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox"/>{r}</label>)}
          <Evidence index={index} id={a.schoolwork.id}/>
        </>}
        {!check && (a?.description || !t.sheets.length) && (
          <details className="mt-2 text-sm text-stone-700" open={!t.sourceUrl && !t.sheets.length}>
            <summary className="cursor-pointer font-medium text-indigo-700">{a?.description ? "Directions and help" : "Help me start"}</summary>
            {a?.description && <p className="mt-1 whitespace-pre-line wrap-anywhere">{a.description}</p>}
            <p className="mt-2">{startingPoint(`${t.title} ${a?.description ?? ""}`, a?.type)}</p>
            <div className="mt-2 flex flex-wrap gap-3">
              <Link href={`/lessons?class=${t.classId}`} className={link}>Find class notes</Link>
              {practice.has(t.id) && <a href={`/practice/start?set=${practice.get(t.id)}`} className={link}>Try related practice</a>}
            </div>
          </details>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {!check && t.sheets.map((s) => (
            <Link key={s.id} href={`/homework/work/${s.id}#resume`} className={primary}>
              {t.sheets.length === 1 ? t.action : `${s.answered ? "Continue" : "Start"} · ${s.title}`}
            </Link>
          ))}
          {t.sourceUrl && (
            <a href={t.sourceUrl} target="_blank" rel="noreferrer" className={t.sheets.length && !check ? link : primary}>
              {t.classroom ? check ? "Check in Classroom" : "Open in Classroom" : "Open assignment"}
            </a>
          )}
          {a && !a.parent_mark && !(a.schoolwork?.mode==="in_class" && a.schoolwork.kind==="assessment") && (
            <form action={tickHomework}>
              <input type="hidden" name="id" value={a.id} />
              <input type="hidden" name="done" value={check ? "0" : "1"} />
              <button aria-label={`${mark} · ${t.title}`} className={secondary}>{mark}</button>
            </form>
          )}
        </div>
        {fb && <WorkFeedback fb={fb} timezone={profile.timezone} />}
      </li>
    );
  }

  function list(title: string, tasks: StudentTask[], check = false) {
    if (!tasks.length) return null;
    return (
      <Card>
        <H2>{title} <Badge tone={check ? "indigo" : "gray"}>{tasks.length}</Badge></H2>
        <ul className="divide-y divide-stone-100">{tasks.map((t) => row(t, check))}</ul>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Homework</h1>
        <p className={`mt-1 text-sm ${stale ? "text-amber-800" : "text-stone-600"}`}>{sync}</p>
        {win && <p className="mt-1 text-sm font-medium text-emerald-800">{win}</p>}
      </div>
      {list("Due today", now)}
      {first && (
        <Card>
          <H2>Catch up <Badge tone="amber">{catchUp.length}</Badge></H2>
          <p className="mb-2 text-sm text-stone-600">{first.ready ? "Your written answers are ready. Check the document and turn it in." : first.hasWork ? "Start with this one. You already have work attached or saved." : "Start with one missing assignment."}</p>
          <ul>{row(first)}</ul>
          {classes.map((c) => {
            const group = rest.filter((t) => t.classId === c.id);
            return group.length ? (
              <details key={c.id} className="mt-3 border-t border-stone-100 pt-3">
                <summary className="cursor-pointer text-sm font-medium">{c.name} · {group.length} more</summary>
                <ul className="mt-3 divide-y divide-stone-100">{group.map((t) => row(t))}</ul>
              </details>
            ) : null;
          })}
        </Card>
      )}
      {list("Awaiting confirmation", pending, true)}
      {list("Coming up", later)}
      {list(undated.some(t=>!t.sheets.length)?"Without a deadline":"Worksheets without a deadline", undated)}
      {!due.length && !catchUp.length && !pending.length && !undated.length && (
        <Card><Empty>{stale ? "No open homework in the last update." : "You’re caught up on tracked homework."}</Empty></Card>
      )}
      {recent.length > 0 && (
        <Card>
          <H2>Recent feedback <Badge>{recent.length}</Badge></H2>
          <ul className="divide-y divide-stone-100">
            {recent.map((f) => {
              const item = recentItems.find((i) => i.id === f.classwork_id);
              if (!item) return null;
              return (
                <li key={f.id} className="py-3">
                  <p className="font-medium">{item.source_url ? <a href={item.source_url} target="_blank" rel="noreferrer" className="underline">{item.title}</a> : item.title}</p>
                  <p className="text-sm text-stone-500">{classes.find((c) => c.id === item.class_id)?.name}</p>
                  <WorkFeedback fb={f} timezone={profile.timezone} />
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {closed.length > 0 && (
        <Card>
          <details>
            <summary className="cursor-pointer font-semibold">Completed or excused ({closed.length})</summary>
            <ul className="mt-2 divide-y divide-stone-100">
              {closed.map((t) => {
                const a = t.assignment!;
                const excused = a.parent_mark === "not_needed";
                return (
                  <li key={t.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div><p>{t.title}</p><p className="text-sm text-stone-500">{t.className}</p></div>
                    <Badge tone={excused ? "gray" : "green"}>{excused ? "Not needed" : a.status === "graded" ? "Graded" : a.status === "submitted" ? "Submitted" : "Parent confirmed"}</Badge>
                  </li>
                );
              })}
            </ul>
          </details>
        </Card>
      )}
    </div>
  );
}

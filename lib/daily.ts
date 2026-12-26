import { notices,schoolworkIndex } from "@/lib/schoolwork/view";
import { createElement } from "react";
import { ParentDailyUpdate, parentDailySubject } from "@/emails/ParentDailyUpdate";
import { DEFAULT_PREFS } from "@/lib/auth";
import { classroomFreshness } from "@/lib/classroom/fresh";
import { feedbackSince } from "@/lib/coach/feedback";
import { LEVEL_LABEL } from "@/lib/coach/schema";
import { news } from "@/lib/classroom/view";
import { addDays, localDate, prettyDate } from "@/lib/dates";
import { sendOnce, type SendResult } from "@/lib/email";
import { env } from "@/lib/env";
import { homeworkState, parentHomework } from "@/lib/homework";
import { practicePreviews } from "@/lib/student/recommend";
import { studentReminder } from "@/lib/student/reminder";
import { dueLabel, parentAssignments } from "@/lib/parent-assignments";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkChangeRow, ClassworkRow, HomeworkChangeRow, Profile, SessionRow } from "@/lib/types";

export type DailyItem = { id: string; title: string; className: string; due: string | null; tag: string | null };
export type DailyFeedback = { assignmentId: string | null; title: string; className: string; due: string | null; level: string | null; finished: boolean; summary: string; strengths: string[]; improve: { where: string; what: string }[]; unanswered: string[] };
export type DailyData = {
  notices?: Awaited<ReturnType<typeof notices>>;
  date: string;
  prettyDate: string;
  studentName: string;
  parent: { missing: DailyItem[]; today: DailyItem[]; tomorrow: DailyItem[]; week: DailyItem[]; latest: string | null };
  due: DailyItem[];
  confirm: DailyItem[];
  missing: DailyItem[];
  olderMissing: { className: string; count: number }[];
  changes: { what: string; title: string; className: string }[];
  moreChanges: number;
  /** What appeared or changed on the Classwork pages that is not homework: lessons, notes, materials, grades. */
  classroom: {
    items: { title: string; className: string; what: string }[];
    more: number;
    /** When Classroom was last read, in words. Null until a collector has reported. */
    lastRead: string | null;
    /** Set when today's reading is missing: why. */
    stale: string | null;
  };
  done: DailyItem[];
  /** Feedback written on the student's own work since yesterday's email, before the teacher grades it. */
  feedback: { items: DailyFeedback[]; more: number };
  practice: {
    today: { answered: number; solved: number };
    week: { answered: number; solved: number; setsFinished: number; taught: number };
    waiting: { id: string; title: string; url: string }[];
  };
  appUrl: string;
};

const MAX_CHANGES = 8;
const MAX_FEEDBACK = 5;

const byCount = (m: Map<string, number>) => [...m.entries()].map(([className, count]) => ({ className, count })).sort((a, b) => b.count - a.count);

/** Everything the daily email says, built from the database. No model call. */
export async function buildDailyUpdate(opts: { now?: Date } = {}): Promise<DailyData> {
  const now = opts.now ?? new Date();
  const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const student = students[0] ?? null;
  const tz = student?.timezone ?? "America/New_York";
  const today = localDate(tz, now);
  const appUrl = env.appUrl();
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const all = await parentAssignments();
  const firstName = student?.display_name?.split(" ")[0] || "Student";

  const groups = parentHomework(all, today);
  const item = (a: AssignmentRow, tag: string | null = null): DailyItem => ({
    id: a.id,
    title: a.title,
    className: className(a.class_id),
    due: dueLabel(a, a.due_date === today ? "today" : a.due_date === addDays(today, 1) ? "tomorrow" : undefined),
    tag,
  });
  const dueToday = groups.dueToday.map((a) => item(a));
  const tomorrow = groups.dueTomorrow.map((a) => item(a));
  const week = groups.week.map((a) => item(a));
  const due = [...dueToday, ...tomorrow, ...week];
  const confirm = groups.confirm.map((a) => item(a, `${firstName} says done`));
  const missing = groups.missing.map((a) => item(a));
  const older = new Map<string, number>();
  for (const a of groups.olderMissing) older.set(className(a.class_id), (older.get(className(a.class_id)) ?? 0) + 1);

  // What changed since this time yesterday.
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const log = must(await db().from("homework_changes").select("*").gte("created_at", since).order("created_at"), "changes") as HomeworkChangeRow[];
  const find = (id: string) => all.find((a) => a.id === id);
  const isDone = (v: string | null) => /turned in|submitted|graded|done/i.test(v ?? "") && !/undone|not/i.test(v ?? "");
  const done: DailyItem[] = [];
  const changes: DailyData["changes"] = [];
  for (const c of log) {
    const a = find(c.assignment_id);
    if (!a) continue;
    if ((c.kind === "status" || c.kind === "marked") && isDone(c.to_value)) {
      if (c.to_value === "student_done" || homeworkState(a, today) !== "done") continue;
      const by = c.kind === "status" ? `Classroom: ${c.to_value}` : "Marked done by a parent";
      if (!done.some((d) => d.title === a.title && d.className === className(a.class_id))) done.push(item(a, by));
      continue;
    }
    if(c.kind==="marked" && c.to_value==="cancelled") changes.push({what:"Cancelled", title:a.title, className:className(a.class_id)});
    else if (c.kind === "new") changes.push({ what: a.due_date ? `New, due ${prettyDate(a.due_date)}` : `New (${c.to_value ?? "assigned"})`, title: a.title, className: className(a.class_id) });
    else if (c.kind === "status") changes.push({ what: `Now ${c.to_value}`, title: a.title, className: className(a.class_id) });
    else if (c.kind === "due") changes.push({ what: c.to_value ? `Due date now ${prettyDate(c.to_value)}` : "Due date removed", title: a.title, className: className(a.class_id) });
    else if (c.kind === "marked" && c.to_value === "not_needed" && a.parent_mark === "not_needed") changes.push({ what: "Marked not needed", title: a.title, className: className(a.class_id) });
    else if (c.kind === "marked" && c.to_value === "removed") changes.push({ what: "Taken down by the teacher", title: a.title, className: className(a.class_id) });
  }

  // The rest of the Classwork pages: what was posted or graded that is not on the homework list above.
  const seen = must(await db().from("classwork_changes").select("*").gte("created_at", since).order("created_at"), "classwork changes") as ClassworkChangeRow[];
  const classroomItems: DailyData["classroom"]["items"] = [];
  if (seen.length) {
    const ids = [...new Set(seen.map((c) => c.classwork_id))];
    const rows: Pick<ClassworkRow, "id" | "title">[] = [];
    for (let i = 0; i < ids.length; i += 200) rows.push(...(must(await db().from("classwork").select("id, title").in("id", ids.slice(i, i + 200)), "classwork") as Pick<ClassworkRow, "id" | "title">[]));
    const homework = new Set(all.map((a) => a.classwork_id).filter(Boolean));
    const index=await schoolworkIndex(true);
    for(const s of index.evidence) if(index.byId.get(s.item_id)?.assignment_id) homework.add(s.post.id);
    for (const n of news(seen, rows)) {
      // homework already has its own lines; its grade is the one thing they do not carry
      if (homework.has(n.classwork_id) && !n.text.startsWith("graded")) continue;
      classroomItems.push({ title: n.title, className: className(n.class_id), what: n.text });
    }
  }
  // Feedback on the student's own work, written since this time yesterday.
  const written = await feedbackSince(since);
  const feedbackItems: DailyFeedback[] = [];
  if (written.length) {
    const rows = must(await db().from("classwork").select("id, title, class_id, due_date").in("id", written.map((w) => w.classwork_id)), "classwork") as Pick<ClassworkRow, "id" | "title" | "class_id" | "due_date">[];
    for (const w of written) {
      const row = rows.find((r) => r.id === w.classwork_id);
      if (!row) continue;
      feedbackItems.push({
        assignmentId: all.find((a) => a.classwork_id === row.id)?.id ?? null,
        title: row.title,
        className: className(row.class_id),
        due: row.due_date ? prettyDate(row.due_date) : null,
        level: w.level ? LEVEL_LABEL[w.level] : null,
        finished: w.state === "complete",
        summary: w.feedback.summary,
        strengths: w.feedback.strengths,
        improve: w.feedback.improve.map((p) => ({ where: p.where, what: p.what })),
        unanswered: w.feedback.unanswered,
      });
    }
  }

  const fresh = await classroomFreshness(now);
  const readAt = fresh.lastOk ? new Date(fresh.lastOk.received_at).toLocaleString("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }) : null;

  // Practice.
  let latest: string | null = null;
  const practice: DailyData["practice"] = { today: { answered: 0, solved: 0 }, week: { answered: 0, solved: 0, setsFinished: 0, taught: 0 }, waiting: [] };
  if (student) {
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const attempts = must(await db().from("attempts").select("question_id, verdict, created_at").eq("student_id", student.id).gte("created_at", weekAgo), "attempts") as { question_id: string; verdict: string; created_at: string }[];
    const todays = attempts.filter((a) => localDate(tz, new Date(a.created_at)) === today);
    const solved = (rows: typeof attempts) => new Set(rows.filter((a) => a.verdict === "correct").map((a) => a.question_id)).size;
    practice.today = { answered: todays.length, solved: solved(todays) };
    const sessions = must(await db().from("sessions").select("summary, finished_at").eq("student_id", student.id).eq("state", "finished").gte("finished_at", weekAgo).order("finished_at", { ascending: false }), "sessions") as Pick<SessionRow, "summary" | "finished_at">[];
    const last = sessions[0];
    if (last?.summary?.text && last.finished_at) {
      const text = last.summary.text;
      latest = `${prettyDate(localDate(tz, new Date(last.finished_at)))} · ${text.length > 180 ? text.slice(0, 177) + "…" : text}`;
    }
    const work = must(await db().from("question_work").select("taught, created_at").eq("student_id", student.id).gte("created_at", weekAgo), "work") as { taught: boolean }[];
    practice.week = { answered: attempts.length, solved: solved(attempts), setsFinished: sessions.length, taught: work.filter((w) => w.taught).length };
    practice.waiting = (await practicePreviews(student, now, { classes, assignments: all, freshness: fresh })).slice(0, 3).map(({ id, title }) => ({ id, title, url: `${appUrl}/parent/sets/${id}` }));
  }

  return {
    notices: await notices(today),
    date: today,
    prettyDate: prettyDate(today),
    studentName: firstName,
    parent: { missing: [...missing, ...groups.olderMissing.map((a) => item(a))], today: dueToday, tomorrow, week, latest },
    due,
    confirm,
    missing,
    olderMissing: byCount(older),
    changes: changes.slice(0, MAX_CHANGES),
    moreChanges: Math.max(0, changes.length - MAX_CHANGES),
    classroom: { items: classroomItems.slice(0, MAX_CHANGES), more: Math.max(0, classroomItems.length - MAX_CHANGES), lastRead: readAt, stale: fresh.stale ? fresh.what : fresh.last?.ok === false || fresh.lastOk?.problems.length ? "Some Classroom updates are incomplete." : null },
    done,
    feedback: { items: feedbackItems.slice(0, MAX_FEEDBACK), more: Math.max(0, feedbackItems.length - MAX_FEEDBACK) },
    practice,
    appUrl,
  };
}

export function dailySubject(d: DailyData): string {
  const parts = [
    d.due.length ? `${d.due.length} due this week` : "nothing due this week",
    d.missing.length + d.olderMissing.reduce((n, o) => n + o.count, 0) ? `${d.missing.length + d.olderMissing.reduce((n, o) => n + o.count, 0)} missing` : "",
    d.confirm.length ? `${d.confirm.length} to confirm` : "",
    d.feedback.items.length ? `feedback on ${d.feedback.items.length + d.feedback.more}` : "",
  ].filter(Boolean);
  return `${d.studentName}'s homework, ${d.prettyDate}: ${parts.join(", ")}`;
}

/** Parent preview, requested copies and scheduled delivery use one message. */
export function parentDailyMessage(data: DailyData) {
  return { subject: parentDailySubject(data), body: createElement(ParentDailyUpdate, data) };
}

/**
 * Send today's update to everyone on the sign-in list who has not switched it
 * off. Each person gets it at most once per day, however often this runs.
 * `onlyTo` sends one extra copy to a single address (the "send me a copy" button).
 */
export async function sendDailyUpdate(opts: { onlyTo?: string; now?: Date } = {}): Promise<{ date: string; results: Record<SendResult, number>; errors: string[] }> {
  const data = await buildDailyUpdate({ now: opts.now });
  const profiles = must(await db().from("profiles").select("*"), "profiles") as Profile[];
  const results: Record<SendResult, number> = { sent: 0, already_sent: 0, no_provider: 0, failed: 0 };
  const errors: string[] = [];
  for (const [email, role] of env.allowedEmails()) {
    if (opts.onlyTo && opts.onlyTo !== email) continue;
    const profile = profiles.find((p) => p.email === email);
    const prefs = { ...DEFAULT_PREFS[role], ...(profile?.reminder_prefs ?? {}) } as Profile["reminder_prefs"];
    const enabled = role === "parent" ? prefs.daily_enabled ?? prefs.enabled : prefs.enabled;
    if (!opts.onlyTo && enabled === false) continue;
    try {
      const message = role === "student"
        ? await studentReminder(profile?.role === "student" ? profile : undefined, opts.now)
        : parentDailyMessage(data);
      const r = await sendOnce({
        kind: "daily_update",
        to: email,
        ...message,
        identity: opts.onlyTo ? [data.date, "copy", String((opts.now ?? new Date()).getTime())] : [data.date],
      });
      results[r]++;
    } catch (e) {
      results.failed++;
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { date: data.date, results, errors };
}

import { createElement } from "react";
import { DailyUpdate } from "@/emails/DailyUpdate";
import { DEFAULT_PREFS } from "@/lib/auth";
import { classroomFreshness } from "@/lib/classroom/fresh";
import { feedbackSince } from "@/lib/coach/feedback";
import { LEVEL_LABEL } from "@/lib/coach/schema";
import { news } from "@/lib/classroom/view";
import { addDays, daysBetween, localDate, prettyDate } from "@/lib/dates";
import { sendOnce, type SendResult } from "@/lib/email";
import { env } from "@/lib/env";
import { homeworkState, type HomeworkState } from "@/lib/homework";
import { recommendedSets } from "@/lib/session/recommend";
import { studentReminder } from "@/lib/student/reminder";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkChangeRow, ClassworkRow, HomeworkChangeRow, Profile, SessionRow } from "@/lib/types";

export type DailyItem = { title: string; className: string; due: string | null; tag: string | null };
export type DailyFeedback = { title: string; className: string; due: string | null; level: string | null; finished: boolean; summary: string; strengths: string[]; improve: { where: string; what: string }[]; unanswered: string[] };
export type DailyData = {
  date: string;
  prettyDate: string;
  studentName: string;
  due: DailyItem[];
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
    waiting: { title: string; url: string }[];
  };
  appUrl: string;
};

const RECENT_DAYS = 14;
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
  const all = must(await db().from("assignments").select("*"), "assignments") as AssignmentRow[];
  const firstName = student?.display_name?.split(" ")[0] || "Student";

  const state = new Map<string, HomeworkState>(all.map((a) => [a.id, homeworkState(a, today)]));
  const item = (a: AssignmentRow, tag: string | null = null): DailyItem => ({
    title: a.title,
    className: className(a.class_id),
    due: a.due_date ? (a.due_date === today ? "today" : a.due_date === addDays(today, 1) ? "tomorrow" : prettyDate(a.due_date)) : null,
    tag: tag ?? (state.get(a.id) === "says_done" ? `${firstName} says done` : null),
  });
  const byDue = (a: AssignmentRow, b: AssignmentRow) => (a.due_date ?? "").localeCompare(b.due_date ?? "");

  const due = all
    .filter((a) => ["todo", "says_done"].includes(state.get(a.id)!) && a.due_date && a.due_date >= today && a.due_date <= addDays(today, 7))
    .sort(byDue)
    .map((a) => item(a));
  const missingAll = all.filter((a) => state.get(a.id) === "missing");
  const recent = (a: AssignmentRow) => !a.due_date || daysBetween(a.due_date, today) <= RECENT_DAYS;
  const missing = missingAll.filter(recent).sort(byDue).reverse().map((a) => item(a));
  const older = new Map<string, number>();
  for (const a of missingAll.filter((a) => !recent(a))) older.set(className(a.class_id), (older.get(className(a.class_id)) ?? 0) + 1);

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
      const by = c.kind === "status" ? `Classroom: ${c.to_value}` : c.to_value === "student_done" ? `${firstName} ticked it` : "Marked done by a parent";
      if (!done.some((d) => d.title === a.title && d.className === className(a.class_id))) done.push(item(a, by));
      continue;
    }
    if (c.kind === "new") changes.push({ what: a.due_date ? `New, due ${prettyDate(a.due_date)}` : `New (${c.to_value ?? "assigned"})`, title: a.title, className: className(a.class_id) });
    else if (c.kind === "status") changes.push({ what: `Now ${c.to_value}`, title: a.title, className: className(a.class_id) });
    else if (c.kind === "due") changes.push({ what: c.to_value ? `Due date now ${prettyDate(c.to_value)}` : "Due date removed", title: a.title, className: className(a.class_id) });
    else if (c.kind === "marked" && c.to_value === "not_needed") changes.push({ what: "Marked not needed", title: a.title, className: className(a.class_id) });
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
  const practice: DailyData["practice"] = { today: { answered: 0, solved: 0 }, week: { answered: 0, solved: 0, setsFinished: 0, taught: 0 }, waiting: [] };
  if (student) {
    const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
    const attempts = must(await db().from("attempts").select("question_id, verdict, created_at").eq("student_id", student.id).gte("created_at", weekAgo), "attempts") as { question_id: string; verdict: string; created_at: string }[];
    const todays = attempts.filter((a) => localDate(tz, new Date(a.created_at)) === today);
    const solved = (rows: typeof attempts) => new Set(rows.filter((a) => a.verdict === "correct").map((a) => a.question_id)).size;
    practice.today = { answered: todays.length, solved: solved(todays) };
    const sessions = must(await db().from("sessions").select("*").eq("student_id", student.id).eq("state", "finished").gte("finished_at", weekAgo), "sessions") as SessionRow[];
    const work = must(await db().from("question_work").select("taught, created_at").eq("student_id", student.id).gte("created_at", weekAgo), "work") as { taught: boolean }[];
    practice.week = { answered: attempts.length, solved: solved(attempts), setsFinished: sessions.length, taught: work.filter((w) => w.taught).length };
    practice.waiting = (await recommendedSets(student.id)).slice(0, 3).map(({ set }) => ({ title: set.title, url: `${appUrl}/practice/start?set=${set.id}` }));
  }

  return {
    date: today,
    prettyDate: prettyDate(today),
    studentName: firstName,
    due,
    missing,
    olderMissing: byCount(older),
    changes: changes.slice(0, MAX_CHANGES),
    moreChanges: Math.max(0, changes.length - MAX_CHANGES),
    classroom: { items: classroomItems.slice(0, MAX_CHANGES), more: Math.max(0, classroomItems.length - MAX_CHANGES), lastRead: readAt, stale: fresh.stale ? fresh.what : null },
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
    d.feedback.items.length ? `feedback on ${d.feedback.items.length + d.feedback.more}` : "",
  ].filter(Boolean);
  return `${d.studentName}'s homework, ${d.prettyDate}: ${parts.join(", ")}`;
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
    if (!opts.onlyTo && prefs.enabled === false) continue;
    try {
      const reminder = role === "student" ? await studentReminder(profile?.role === "student" ? profile : undefined, opts.now) : null;
      const r = await sendOnce({
        kind: "daily_update",
        to: email,
        subject: reminder?.subject ?? dailySubject(data),
        identity: opts.onlyTo ? [data.date, "copy", String((opts.now ?? new Date()).getTime())] : [data.date],
        body: reminder?.body ?? createElement(DailyUpdate, data),
      });
      results[r]++;
    } catch (e) {
      results.failed++;
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { date: data.date, results, errors };
}

import { addDays, localDate, weekday } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { QuestionProgress, QuestionRow, QuestionSetRow, SessionRow, SkillRow } from "@/lib/types";

export type ReportLine = { role: "student" | "tutor"; content: string; at: string; has_photo: boolean };
export type ReportAttempt = { at: string; answer: string; verdict: string; scratch: string | null; has_photo: boolean };
export type TeachRecord = { problem: string; steps: { ask: string; work: string; why: string }[]; takeaway: string };

export type ReportItem = {
  /** Stable anchor for links between the summary and the appendix. */
  anchor: string;
  number: number;
  day: string;
  set_title: string;
  skill: string | null;
  question: Pick<QuestionRow, "id" | "type" | "prompt" | "options" | "figure" | "draw_base" | "difficulty">;
  result: "solved" | "skipped" | "flagged" | "not_solved";
  /** Graded tries; for a solved question, the try that was right. */
  tries: number;
  hint_level: number;
  taught: boolean;
  attempts: ReportAttempt[];
  tutor_chat: ReportLine[];
  teach_example: TeachRecord | null;
  teach_chat: ReportLine[];
};

export type WeeklyReport = { from: string; to: string; items: ReportItem[]; totals: { worked: number; solved: number; first_try: number; taught: number } };

/** Monday of the week containing `date` (YYYY-MM-DD). */
export function weekStart(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}

type MessageRow = { session_id: string; question_id: string | null; role: "student" | "tutor"; content: string; photo_path: string | null; channel?: string | null; created_at: string };
type AttemptRow = { hints_used?: number; session_id: string; question_id: string; response_text: string | null; photo_path: string | null; verdict: string; scratch: string | null; created_at: string };
type WorkRow = { session_id: string; question_id: string; taught: boolean; teach_example: TeachRecord | null; created_at: string; taught_at: string | null };

/**
 * Everything the student did on one class's practice during one week
 * (Monday to Sunday in his timezone), one entry per question per session.
 * Read-only, and contains no answer keys: only what he saw and wrote.
 */
export async function buildWeeklyReport(input: { classId: string; studentId: string; from: string; tz: string }): Promise<WeeklyReport> {
  const from = weekStart(input.from);
  const to = addDays(from, 6);
  const empty: WeeklyReport = { from, to, items: [], totals: { worked: 0, solved: 0, first_try: 0, taught: 0 } };

  const sets = must(await db().from("question_sets").select("*").eq("class_id", input.classId), "sets") as QuestionSetRow[];
  if (sets.length === 0) return empty;
  const sessions = must(await db().from("sessions").select("*").eq("student_id", input.studentId).in("set_id", sets.map((s) => s.id)), "sessions") as SessionRow[];
  if (sessions.length === 0) return empty;
  const sessionIds = sessions.map((s) => s.id);

  // A day of slack either side in UTC, then an exact filter on his local date.
  const lo = `${addDays(from, -1)}T00:00:00Z`;
  const hi = `${addDays(to, 2)}T00:00:00Z`;
  const inWeek = (at: string) => {
    const d = localDate(input.tz, new Date(at));
    return d >= from && d <= to;
  };
  const attempts = (must(await db().from("attempts").select("*").in("session_id", sessionIds).gte("created_at", lo).lt("created_at", hi).order("created_at"), "attempts") as AttemptRow[]).filter((a) => inWeek(a.created_at));
  const messages = (must(await db().from("messages").select("*").in("session_id", sessionIds).gte("created_at", lo).lt("created_at", hi).order("created_at"), "messages") as MessageRow[]).filter((m) => m.question_id && inWeek(m.created_at));
  const work = (must(await db().from("question_work").select("*").in("session_id", sessionIds), "work") as WorkRow[]);

  // every (session, question) he touched this week, in the order he first touched it
  const firstTouch = new Map<string, string>();
  const touch = (sessionId: string, questionId: string, at: string) => {
    const k = `${sessionId}|${questionId}`;
    if (!firstTouch.has(k) || at < firstTouch.get(k)!) firstTouch.set(k, at);
  };
  for (const a of attempts) touch(a.session_id, a.question_id, a.created_at);
  for (const m of messages) touch(m.session_id, m.question_id!, m.created_at);
  for (const w of work) {
    if (inWeek(w.created_at)) touch(w.session_id, w.question_id, w.created_at);
    if (w.taught_at && inWeek(w.taught_at)) touch(w.session_id, w.question_id, w.taught_at);
  }
  if (firstTouch.size === 0) return empty;

  const questionIds = [...new Set([...firstTouch.keys()].map((k) => k.split("|")[1]))];
  const questions = must(await db().from("questions").select("*").in("id", questionIds), "questions") as QuestionRow[];
  const skills = must(await db().from("skills").select("*").eq("class_id", input.classId), "skills") as SkillRow[];

  const items: ReportItem[] = [];
  const ordered = [...firstTouch.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  for (const [key, at] of ordered) {
    const [sessionId, questionId] = key.split("|");
    const q = questions.find((x) => x.id === questionId);
    const session = sessions.find((s) => s.id === sessionId);
    if (!q || !session) continue;
    const mine = attempts.filter((a) => a.session_id === sessionId && a.question_id === questionId);
    const chat = messages.filter((m) => m.session_id === sessionId && m.question_id === questionId);
    const w = work.find((x) => x.session_id === sessionId && x.question_id === questionId);
    const taught = Boolean(w?.taught && inWeek(w.taught_at ?? w.created_at));
    const progress: Partial<QuestionProgress> = session.progress?.[questionId] ?? {};
    const graded = mine.filter((a) => a.verdict !== "unclear");
    const rightAt = graded.findIndex((a) => a.verdict === "correct");
    // Session progress can change the following week. Only a correct attempt
    // recorded in this week belongs in this week's solved count.
    const result: ReportItem["result"] = rightAt >= 0 ? "solved" : progress.outcome === "skipped" ? "skipped" : progress.outcome === "flagged" ? "flagged" : "not_solved";
    const line = (m: MessageRow): ReportLine => ({ role: m.role, content: m.content, at: m.created_at, has_photo: Boolean(m.photo_path) });
    const number = items.length + 1;
    items.push({
      anchor: `problem-${number}`,
      number,
      day: localDate(input.tz, new Date(at)),
      set_title: sets.find((s) => s.id === session.set_id)?.title ?? "Practice",
      skill: skills.find((s) => s.id === q.skill_id)?.name ?? null,
      question: { id: q.id, type: q.type, prompt: q.prompt, options: q.options, figure: q.figure, draw_base: q.draw_base, difficulty: q.difficulty },
      result,
      // A resumed problem can also have tries from an earlier week.
      tries: rightAt >= 0 ? Math.max(rightAt + 1, progress.tries ?? 0) : graded.length,
      hint_level: mine.at(-1)?.hints_used ?? progress.hint_level ?? 0,
      taught,
      attempts: mine.map((a) => ({ at: a.created_at, answer: a.response_text ?? "", verdict: a.verdict, scratch: a.scratch, has_photo: Boolean(a.photo_path) })),
      tutor_chat: chat.filter((m) => m.channel !== "teach").map(line),
      teach_example: taught && w ? w.teach_example : null,
      teach_chat: chat.filter((m) => m.channel === "teach").map(line),
    });
  }
  return {
    from,
    to,
    items,
    totals: {
      worked: items.length,
      solved: items.filter((i) => i.result === "solved").length,
      first_try: items.filter((i) => i.result === "solved" && i.tries === 1 && i.hint_level === 0 && !i.taught).length,
      taught: items.filter((i) => i.taught).length,
    },
  };
}

import { replacementFor } from "@/lib/practice/replacement";
import { HttpError } from "@/lib/auth";
import { db, must } from "@/lib/supabase/admin";
import { toStudentQuestion } from "@/lib/student/project";
import type { QuestionRow, QuestionSetRow, SessionRow, StudentQuestion } from "@/lib/types";
import { initialQueue } from "./adaptive";

export async function setQuestions(setId: string): Promise<QuestionRow[]> {
  const rows = must(
    await db().from("questions").select("*").eq("set_id", setId).eq("verification_status", "verified").eq("flagged", false).order("position"),
    "questions",
  ) as QuestionRow[];
  return rows;
}

/** Start (or resume) the student's run through a ready set. */
export async function startSession(studentId: string, setId: string): Promise<SessionRow> {
  const set = (await db().from("question_sets").select("*").eq("id", setId).maybeSingle()).data as QuestionSetRow | null;
  if (!set || set.status !== "ready") throw new HttpError(404, "That practice set isn't available.");
  const existing = must(await db().from("sessions").select("*").eq("student_id", studentId).eq("set_id", setId).eq("state", "active").limit(1), "sessions") as SessionRow[];
  if (existing[0]) return existing[0];
  // An old bookmark can resume existing work, but starts only the new version.
  const replacement = await replacementFor(setId);
  if (replacement?.status === "ready") return startSession(studentId, replacement.id);
  const queue = initialQueue(await setQuestions(setId));
  if (!queue.length) throw new HttpError(404, "That practice set has no questions yet.");
  return must(
    await db()
      .from("sessions")
      .insert({ student_id: studentId, set_id: setId, state: "active", current_question_id: queue[0], queue: queue.slice(1), done: [], progress: {} })
      .select("*")
      .single(),
    "start session",
  ) as SessionRow;
}

export type ChatMessage = { id: string; role: "student" | "tutor"; content: string; has_photo: boolean };

export type SessionView = {
  session_id: string;
  set_title: string;
  state: SessionRow["state"];
  position: number;
  total: number;
  question: StudentQuestion | null;
  messages: ChatMessage[];
  tries: number;
  summary: SessionRow["summary"];
};

/** Everything the practice screen needs. Built only from student-safe data. */
export async function sessionView(session: SessionRow): Promise<SessionView> {
  const set = must(await db().from("question_sets").select("id, title").eq("id", session.set_id).single(), "set") as Pick<QuestionSetRow, "id" | "title">;
  let question: StudentQuestion | null = null;
  let messages: ChatMessage[] = [];
  if (session.state === "active" && session.current_question_id) {
    const q = (await db().from("questions").select("*").eq("id", session.current_question_id).maybeSingle()).data as QuestionRow | null;
    if (q) question = toStudentQuestion(q);
    const rows = must(
      await db().from("messages").select("id, role, content, photo_path, channel").eq("session_id", session.id).eq("question_id", session.current_question_id).order("created_at"),
      "messages",
    ) as { id: string; role: "student" | "tutor"; content: string; photo_path: string | null; channel?: string | null }[];
    // the chat inside "Teach me" is its own conversation and is not shown in the main one
    messages = rows.filter((m) => m.channel !== "teach").map((m) => ({ id: m.id, role: m.role, content: m.content, has_photo: Boolean(m.photo_path) }));
  }
  const doneCount = session.done.length;
  return {
    session_id: session.id,
    set_title: set.title,
    state: session.state,
    position: doneCount + (question ? 1 : 0),
    total: doneCount + (question ? 1 : 0) + session.queue.length,
    question,
    messages,
    tries: session.current_question_id ? session.progress[session.current_question_id]?.tries ?? 0 : 0,
    summary: session.summary,
  };
}

export async function ownSession(studentId: string, sessionId: string): Promise<SessionRow> {
  const s = (await db().from("sessions").select("*").eq("id", sessionId).maybeSingle()).data as SessionRow | null;
  if (!s || s.student_id !== studentId) throw new HttpError(404, "Session not found.");
  return s;
}

/** Make sure the per-question work record exists (taught = false until he uses "Teach me"). */
export async function ensureWork(session: Pick<SessionRow, "id">, questionId: string, studentId: string): Promise<string> {
  const found = (await db().from("question_work").select("id").eq("session_id", session.id).eq("question_id", questionId).maybeSingle()).data as { id: string } | null;
  if (found) return found.id;
  const made = must(await db().from("question_work").insert({ session_id: session.id, question_id: questionId, student_id: studentId, taught: false }).select("id").single(), "work record") as { id: string };
  return made.id;
}

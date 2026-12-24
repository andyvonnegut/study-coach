import { z } from "zod";
import { HttpError } from "@/lib/auth";
import { leaksAnswer } from "@/lib/grading/leak";
import { callStructured, modelFor } from "@/lib/llm";
import { teachChatPrompt, teachPrompt } from "@/lib/prompts";
import { AnswerGate } from "./gate";
import { db, must } from "@/lib/supabase/admin";
import { toStudentQuestion } from "@/lib/student/project";
import type { Profile, QuestionProgress, QuestionRow, QuestionSecretsRow } from "@/lib/types";
import { ensureWork, ownSession, sessionView, type SessionView } from "./service";

/** A worked example of a problem like the current one. Safe to send to the browser: it never contains the real answer. */
export const WorkedExample = z.object({
  problem: z.string(),
  steps: z.array(z.object({ ask: z.string(), work: z.string(), why: z.string() })),
  takeaway: z.string(),
});
export type WorkedExample = z.infer<typeof WorkedExample>;

/** A worked example counts as a strong hint when mastery is scored. */
const TEACH_HINT_LEVEL = 2;
const NOTE = "📘 Asked for “Teach me”: a worked example of a similar problem.";

/**
 * "Teach me": write a similar problem (different numbers, different answer)
 * and solve it step by step. The real question's answer must not appear, so
 * every piece of the example goes through the same leak check as tutor text.
 */
export async function teachExample(profile: Profile, sessionId: string): Promise<{ example: WorkedExample; view: SessionView }> {
  const session = await ownSession(profile.id, sessionId);
  if (session.state !== "active" || !session.current_question_id) throw new HttpError(409, "This session is already finished.");
  const q = must(await db().from("questions").select("*").eq("id", session.current_question_id).single(), "question") as QuestionRow;
  const secrets = must(await db().from("question_secrets").select("*").eq("question_id", q.id).single(), "secrets") as QuestionSecretsRow;

  // Written once per question: reopening (or reloading the page) reuses it.
  const kept = session.progress[q.id]?.teach;
  if (kept) return { example: kept, view: await sessionView(session) };

  let example: WorkedExample | null = null;
  for (let attempt = 0; attempt < 2 && !example; attempt++) {
    const draft = await callStructured({
      purpose: "teach",
      tier: "tutor",
      promptVersion: teachPrompt.version,
      system: [{ type: "text", text: teachPrompt.system }],
      content: teachPrompt.build({ question: toStudentQuestion(q), answerKey: secrets.answer_key, solution: secrets.solution, retry: attempt > 0 }),
      schema: WorkedExample,
      effort: "medium",
      maxTokens: 6000,
      timeoutMs: 90_000,
    });
    const steps = draft.steps.filter((s) => s.work.trim()).slice(0, 8);
    const pieces = [draft.problem, draft.takeaway, ...steps.flatMap((s) => [s.ask, s.work, s.why])];
    const leaks = pieces.some((p) => leaksAnswer(p, secrets.answer_key, secrets.accepted_forms));
    if (!leaks && steps.length >= 2 && draft.problem.trim()) example = { ...draft, steps };
  }
  if (!example) throw new HttpError(502, "I couldn't put together a good example just now. Try “I'm stuck” for a hint instead.");

  const prev: Partial<QuestionProgress> = session.progress[q.id] ?? {};
  const progress: QuestionProgress = { tries: 0, outcome: null, first_try_correct: false, ...prev, hint_level: Math.max(prev.hint_level ?? 0, TEACH_HINT_LEVEL), teach: example };
  const updated = { ...session.progress, [q.id]: progress };
  await db().from("sessions").update({ progress: updated }).eq("id", session.id);
  // The durable record: that he was taught, and exactly what he was shown.
  const workId = await ensureWork(session, q.id, profile.id);
  await db().from("question_work").update({ taught: true, teach_example: example, teach_prompt_version: teachPrompt.version, taught_at: new Date().toISOString() }).eq("id", workId);
  // Shows in the chat, and tells the tutor (and the parent) that he has seen a worked example.
  must(
    await db().from("messages").insert({ session_id: session.id, question_id: q.id, student_id: profile.id, role: "student", content: NOTE, photo_path: null }).select("id").single(),
    "save note",
  );
  return { example, view: await sessionView({ ...session, progress: updated }) };
}

export const TeachAsk = z.object({
  session_id: z.string().uuid(),
  message: z.string().trim().min(1).max(600),
  /** How many steps he has opened, and which one he is looking at (0-based), for context. */
  opened: z.number().int().min(0).max(8),
  history: z.array(z.object({ role: z.enum(["student", "tutor"]), content: z.string().max(1500) })).max(12),
});
export type TeachAsk = z.infer<typeof TeachAsk>;

const TeachReply = z.object({ reply: z.string() });

/**
 * A question about the worked example, asked inside the "Teach me" pop-up.
 * The model is given the example (the server's stored copy) but not the real
 * answer key, and its reply still goes through the answer gate, so even a
 * "now do my real one" request cannot produce the answer.
 */
export async function teachAsk(profile: Profile, input: TeachAsk): Promise<{ reply: string }> {
  const session = await ownSession(profile.id, input.session_id);
  if (session.state !== "active" || !session.current_question_id) throw new HttpError(409, "This session is already finished.");
  const q = must(await db().from("questions").select("*").eq("id", session.current_question_id).single(), "question") as QuestionRow;
  const example = session.progress[q.id]?.teach;
  if (!example) throw new HttpError(409, "Open “Teach me” first.");
  const secrets = must(await db().from("question_secrets").select("*").eq("question_id", q.id).single(), "secrets") as QuestionSecretsRow;

  const opened = Math.min(input.opened, example.steps.length);
  // Earlier turns come from the stored record, not from what the browser sends.
  const stored = (must(await db().from("messages").select("role, content, channel").eq("session_id", session.id).eq("question_id", q.id).order("created_at"), "teach history") as { role: "student" | "tutor"; content: string; channel?: string | null }[])
    .filter((m) => m.channel === "teach")
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content }));
  const out = await callStructured({
    purpose: "teach",
    tier: "tutor",
    promptVersion: teachChatPrompt.version,
    system: [{ type: "text", text: teachChatPrompt.system }],
    content: teachChatPrompt.build({ question: toStudentQuestion(q), example, opened, askingAbout: opened > 0 ? opened - 1 : null, history: stored, message: input.message }),
    schema: TeachReply,
    effort: "low",
    maxTokens: 2000,
    timeoutMs: 60_000,
  });
  let released = "";
  const gate = new AnswerGate("guard", secrets.answer_key, secrets.accepted_forms, (t) => (released += t));
  gate.push(out.reply);
  const reply = gate.finish(false).trim() || "Let's stay with the example. Which part of this step is confusing?";
  // Keep both sides, in order, with what is needed to replay the turn later.
  const base = { session_id: session.id, question_id: q.id, student_id: profile.id, channel: "teach", photo_path: null };
  must(await db().from("messages").insert({ ...base, role: "student", content: input.message, meta: { steps_opened: opened } }).select("id").single(), "save question");
  must(
    await db().from("messages").insert({ ...base, role: "tutor", content: reply, prompt_version: teachChatPrompt.version, meta: { steps_opened: opened, model: modelFor("tutor") } }).select("id").single(),
    "save reply",
  );
  return { reply };
}

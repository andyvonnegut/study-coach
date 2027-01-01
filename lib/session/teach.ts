import { z } from "zod";
import { HttpError } from "@/lib/auth";
import { leaksAnswer } from "@/lib/grading/leak";
import { JsonStrings, type JsonPath } from "@/lib/jsonStrings";
import { callStructured, modelFor } from "@/lib/llm";
import { teachChatPrompt, teachPrompt } from "@/lib/prompts";
import { exampleVisuals, TeachFigures } from "./teachFigures";
import { AnswerGate } from "./gate";
import { db, must } from "@/lib/supabase/admin";
import { toStudentQuestion } from "@/lib/student/project";
import type { Profile, QuestionProgress, QuestionRow, QuestionSecretsRow } from "@/lib/types";
import { ensureWork, ownSession, sessionView, type SessionView } from "./service";

/** A worked example of a problem like the current one. Safe to send to the browser: it never contains the real answer. */
export const WorkedExample = z.object({
  problem: z.string(),
  figures: TeachFigures.optional(),
  steps: z.array(z.object({ ask: z.string(), work: z.string(), why: z.string() })),
  takeaway: z.string(),
});
// Require figures in visual model replies. Text-only, older and still-streaming examples can omit them.
const VisualExample = WorkedExample.extend({ figures: TeachFigures });
const TextExample = WorkedExample.omit({ figures: true });
export type WorkedExample = z.infer<typeof WorkedExample>;

/** A worked example counts as a strong hint when mastery is scored. */
const TEACH_HINT_LEVEL = 2;
const NOTE = "📘 Asked for “Teach me”: a worked example of a similar problem.";

/** One finished part of the example, sent to the browser while the rest is still being written. */
export type TeachPiece =
  | { t: "problem"; v: string }
  | { t: "figures"; v: z.infer<typeof TeachFigures> }
  | { t: "step"; i: number; part: "ask" | "work" | "why"; v: string }
  | { t: "takeaway"; v: string }
  /** What was sent so far has been dropped; a new example follows. */
  | { t: "restart" };
/** Everything the "Teach me" request sends: pieces as they are written, then the stored example (or an error). */
export type TeachEvent = TeachPiece | { t: "done"; example: WorkedExample; view: SessionView } | { t: "error"; message: string };

const MAX_STEPS = 8;
const STEP_PARTS = ["ask", "work", "why"] as const;

function pieceAt(path: JsonPath, v: string): TeachPiece | null {
  if (path.length === 1 && path[0] === "problem") return { t: "problem", v };
  if (path.length === 1 && path[0] === "takeaway") return { t: "takeaway", v };
  const [steps, i, part] = path;
  if (path.length === 3 && steps === "steps" && typeof i === "number" && i < MAX_STEPS) {
    const known = STEP_PARTS.find((p) => p === part);
    if (known) return { t: "step", i, part: known, v };
  }
  return null;
}

/**
 * "Teach me": write a similar problem (different numbers, different answer)
 * and solve it step by step. The real question's answer must not appear, so
 * every piece of the example goes through the same leak check as tutor text.
 *
 * Pieces are passed to `emit` as soon as each one is complete and has passed
 * that check, so he can start reading before the last step is written. If a
 * later piece fails, "restart" is emitted and the example is written again.
 */
export async function teachExample(profile: Profile, sessionId: string, emit: (piece: TeachPiece) => void = () => {}): Promise<{ example: WorkedExample; view: SessionView }> {
  const session = await ownSession(profile.id, sessionId);
  if (session.state !== "active" || !session.current_question_id) throw new HttpError(409, "This session is already finished.");
  const q = must(await db().from("questions").select("*").eq("id", session.current_question_id).single(), "question") as QuestionRow;
  const secrets = must(await db().from("question_secrets").select("*").eq("question_id", q.id).single(), "secrets") as QuestionSecretsRow;

  // Rebuild a legacy text-only example once if the question needs a visual.
  const visuals = exampleVisuals(q, secrets);
  const kept = session.progress[q.id]?.teach;
  if (kept && visuals.valid(kept.figures)) return { example: kept, view: await sessionView(session) };

  let example: WorkedExample | null = null;
  let sent = 0; // pieces of the current draft that he can see
  const restart = () => {
    if (sent > 0) emit({ t: "restart" });
    sent = 0;
  };
  for (let attempt = 0; attempt < 2 && !example; attempt++) {
    let reader = new JsonStrings("figures");
    let spoiled = false; // a piece of this draft gave the answer away: show nothing more from it
    const draft: WorkedExample = await callStructured({
      purpose: "teach",
      tier: "tutor",
      promptVersion: teachPrompt.version,
      system: [{ type: "text", text: teachPrompt.system }],
      content: teachPrompt.build({ gradeLevel: profile.grade_level ?? null, question: toStudentQuestion(q), answerKey: secrets.answer_key, solution: secrets.solution, figureKinds: visuals.kinds, retry: attempt > 0 }),
      schema: visuals.kinds.length ? VisualExample : TextExample,
      effort: "medium",
      maxTokens: 6000,
      timeoutMs: 90_000,
      onDelta: (delta) => {
        for (const { path, value } of reader.feed(delta)) {
          if (spoiled || !value.trim()) continue;
          // Nested labels/cells never stream individually. Release the complete drawing only after the same checks as the saved copy.
          if (path.length === 1 && path[0] === "figures") {
            let raw: unknown;
            try { raw = JSON.parse(value); } catch { continue; }
            const figures = TeachFigures.safeParse(raw);
            if (!figures.success || !visuals.valid(figures.data)) {
              spoiled = true;
              restart();
            } else {
              sent++;
              emit({ t: "figures", v: figures.data });
            }
            continue;
          }
          const piece = pieceAt(path, value);
          if (!piece) continue;
          if (leaksAnswer(value, secrets.answer_key, secrets.accepted_forms)) {
            spoiled = true;
            restart();
          } else {
            sent++;
            emit(piece);
          }
        }
      },
      onRetry: () => {
        reader = new JsonStrings("figures");
        spoiled = false;
        restart();
      },
    });
    const steps = draft.steps.filter((s) => s.work.trim()).slice(0, MAX_STEPS);
    const pieces = [draft.problem, draft.takeaway, ...steps.flatMap((s) => [s.ask, s.work, s.why])];
    const leaks = pieces.some((p) => leaksAnswer(p, secrets.answer_key, secrets.accepted_forms));
    if (!leaks && steps.length >= 2 && draft.problem.trim() && visuals.valid(draft.figures)) example = { ...draft, steps };
    else restart();
  }
  if (!example) throw new HttpError(502, "I couldn't put together a good example just now. Try “I'm stuck” for a hint instead.");

  // Writing took a while and he may have answered in the meantime, so add to the session as it is now.
  const now = await ownSession(profile.id, sessionId);
  const prev: Partial<QuestionProgress> = now.progress[q.id] ?? {};
  const progress: QuestionProgress = { tries: 0, outcome: null, first_try_correct: false, ...prev, hint_level: Math.max(prev.hint_level ?? 0, TEACH_HINT_LEVEL), teach: example };
  const updated = { ...now.progress, [q.id]: progress };
  await db().from("sessions").update({ progress: updated }).eq("id", session.id);
  // The durable record: that he was taught, and exactly what he was shown.
  const workId = await ensureWork(session, q.id, profile.id);
  await db().from("question_work").update({ taught: true, teach_example: example, teach_prompt_version: teachPrompt.version, taught_at: new Date().toISOString() }).eq("id", workId);
  // Shows in the chat, and tells the tutor (and the parent) that he has seen a worked example.
  if (!prev.teach) must(
    await db().from("messages").insert({ session_id: session.id, question_id: q.id, student_id: profile.id, role: "student", content: NOTE, photo_path: null }).select("id").single(),
    "save note",
  );
  return { example, view: await sessionView({ ...now, progress: updated }) };
}

export const TeachAsk = z.object({
  session_id: z.string().uuid(),
  message: z.string().trim().min(1).max(600),
  /** Which step he is asking about (1 = the first), if he picked one. */
  step: z.number().int().min(1).max(MAX_STEPS).optional(),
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

  const step = input.step && input.step <= example.steps.length ? input.step : null;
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
    content: teachChatPrompt.build({ gradeLevel: profile.grade_level ?? null, question: toStudentQuestion(q), example, askingAbout: step, history: stored, message: input.message }),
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
  must(await db().from("messages").insert({ ...base, role: "student", content: input.message, meta: { step } }).select("id").single(), "save question");
  must(
    await db().from("messages").insert({ ...base, role: "tutor", content: reply, prompt_version: teachChatPrompt.version, meta: { step, model: modelFor("tutor") } }).select("id").single(),
    "save reply",
  );
  return { reply };
}

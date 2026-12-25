import { HttpError } from "@/lib/auth";
import { sha256 } from "@/lib/ingest/hash";
import { callStructured, modelFor } from "@/lib/llm";
import { latestContext } from "@/lib/pipeline/steps/refine";
import { homeworkCheckPrompt } from "@/lib/prompts/coach";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkRow, Profile } from "@/lib/types";
import { tidy } from "./guard";
import { WorkReviewSchema, type WorkFeedbackRow } from "./schema";
import { saveAnswer, sheetView, type SheetView } from "./sheets";

/** Checks one answer can have. Enough to revise a few times; not a way to be walked to the answer. */
export const CHECKS_PER_ANSWER = 5;
/** Checks of the whole worksheet. */
export const CHECKS_PER_SHEET = 5;
const NOTES_CHARS = 3000;

export type CheckResult = { feedback: WorkFeedbackRow; checksLeft: number; repeated: boolean };

async function context(view: SheetView) {
  const item = must(await db().from("classwork").select("*").eq("id", view.sheet.classwork_id).single(), "classwork") as ClassworkRow;
  const cls = must(await db().from("classes").select("id, name").eq("id", item.class_id).single(), "class") as Pick<ClassRow, "id" | "name">;
  const notes = await latestContext(cls.id);
  return { item, cls, notes: notes ? JSON.stringify(notes.doc).slice(0, NOTES_CHARS) : "" };
}

async function lastFor(sheetId: string, questionId: string | null): Promise<WorkFeedbackRow | null> {
  let q = db().from("work_feedback").select("*").eq("sheet_id", sheetId).order("created_at", { ascending: false }).limit(1);
  q = questionId ? q.eq("question_id", questionId) : q.is("question_id", null);
  return ((must(await q, "last feedback") as WorkFeedbackRow[])[0]) ?? null;
}

async function review(profile: Profile, view: SheetView, asked: SheetView["questions"], whole: boolean, version: string, questionId: string | null): Promise<WorkFeedbackRow> {
  const { item, cls, notes } = await context(view);
  const out = await callStructured({
    purpose: "homework-check",
    tier: "tutor",
    promptVersion: homeworkCheckPrompt.version,
    system: [{ type: "text", text: homeworkCheckPrompt.system(profile.grade_level ?? null), cache_control: { type: "ephemeral" } }],
    content: homeworkCheckPrompt.build({
      className: cls.name,
      title: view.sheet.title || item.title,
      instructions: view.sheet.instructions,
      passage: view.sheet.passage,
      notes,
      questions: asked.map((q) => ({ label: q.label, prompt: q.prompt, kind: q.kind, options: q.options, answer: q.answer })),
      whole,
    }),
    schema: WorkReviewSchema,
    effort: "low",
    maxTokens: 4000,
    timeoutMs: 80_000,
  });
  // Everything already in front of the student may be quoted back; anything else in quotation marks is wording handed over.
  const { feedback } = tidy(out, [view.sheet.instructions, view.sheet.passage, ...view.questions.flatMap((q) => [q.prompt, q.answer, ...q.options])]);
  return must(
    await db()
      .from("work_feedback")
      .insert({
        classwork_id: view.sheet.classwork_id,
        source: "sheet",
        sheet_id: view.sheet.id,
        question_id: questionId,
        version,
        state: out.state,
        level: out.state === "blank" ? null : out.level,
        grade_level: profile.grade_level ?? null,
        feedback,
        files: [],
        model: modelFor("tutor"),
        prompt_version: homeworkCheckPrompt.version,
      })
      .select("*")
      .single(),
    "store feedback",
  ) as WorkFeedbackRow;
}

/** The student asks what to improve in one answer. The answer as typed is saved first. */
export async function checkAnswer(profile: Profile, input: { question_id: string; text: string }): Promise<CheckResult> {
  const saved = await saveAnswer(profile.id, input.question_id, input.text);
  if (!saved) throw new HttpError(404, "That question isn't on a worksheet you can do here.");
  if (!saved.text.trim()) throw new HttpError(400, "Write your answer first, then check it.");
  const q = must(await db().from("homework_questions").select("sheet_id").eq("id", input.question_id).single(), "question") as { sheet_id: string };
  const view = await sheetView(q.sheet_id, profile.id);
  if (!view) throw new HttpError(404, "That worksheet isn't open for work.");
  const version = sha256(saved.text).slice(0, 16);
  const last = await lastFor(view.sheet.id, input.question_id);
  // The same answer again gets the same feedback, without using up a check.
  if (last && last.version === version) return { feedback: last, checksLeft: Math.max(0, CHECKS_PER_ANSWER - saved.checks), repeated: true };
  if (saved.checks >= CHECKS_PER_ANSWER) throw new HttpError(429, `You've used all ${CHECKS_PER_ANSWER} checks for this answer. Use what they said, or ask your teacher or a parent.`);
  const asked = view.questions.filter((x) => x.id === input.question_id);
  const feedback = await review(profile, view, asked, false, version, input.question_id);
  must(await db().from("homework_answers").update({ checks: saved.checks + 1 }).eq("question_id", input.question_id).eq("student_id", profile.id).select("question_id"), "count check");
  return { feedback, checksLeft: CHECKS_PER_ANSWER - saved.checks - 1, repeated: false };
}

/** The student asks for a last look at the whole worksheet before copying the answers into the document. */
export async function checkSheet(profile: Profile, input: { sheet_id: string }): Promise<CheckResult> {
  const view = await sheetView(input.sheet_id, profile.id);
  if (!view) throw new HttpError(404, "That worksheet isn't open for work.");
  const asked = view.questions.filter((q) => !q.in_doc_only);
  if (!asked.some((q) => q.answer.trim())) throw new HttpError(400, "Answer at least one question first.");
  const version = sha256(asked.map((q) => `${q.id}:${q.answer}`).join("\n")).slice(0, 16);
  const used = (must(await db().from("work_feedback").select("id").eq("sheet_id", view.sheet.id).is("question_id", null), "sheet checks") as { id: string }[]).length;
  const last = await lastFor(view.sheet.id, null);
  if (last && last.version === version) return { feedback: last, checksLeft: Math.max(0, CHECKS_PER_SHEET - used), repeated: true };
  if (used >= CHECKS_PER_SHEET) throw new HttpError(429, `You've used all ${CHECKS_PER_SHEET} checks of the whole worksheet.`);
  const feedback = await review(profile, view, asked, true, version, null);
  return { feedback, checksLeft: CHECKS_PER_SHEET - used - 1, repeated: false };
}

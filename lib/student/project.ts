import type { QuestionRow, StudentQuestion } from "@/lib/types";

/**
 * The one gate between stored questions and the student's browser. It copies
 * an explicit list of fields, so nothing new can leak by being added to a row.
 * Secrets (answer key, solution, hints, mistake map) live in another table and
 * are never passed in here.
 */
export function toStudentQuestion(q: QuestionRow): StudentQuestion {
  return {
    id: q.id,
    type: q.type,
    prompt: q.prompt,
    difficulty: q.difficulty,
    options: q.options ? q.options.map((o) => ({ id: o.id, text: o.text, figure: o.figure })) : null,
    figure: q.figure,
    draw_base: q.draw_base,
  };
}

/** Field names that must never appear in anything sent to a student. */
export const FORBIDDEN_STUDENT_KEYS = [
  "answer_key",
  "accepted_forms",
  "solution",
  "hints",
  "common_wrong",
  "figure_represents",
  "option_represents",
  "verifier_notes",
  "represents",
] as const;

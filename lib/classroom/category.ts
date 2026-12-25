import type { ClassworkCategory, ClassworkFile, ClassworkKind } from "@/lib/types";

/**
 * What a Classwork item is for a family, decided by rule from how teachers
 * actually use the page: some post each day's board notes as an undated
 * "assignment", some post slideshows as materials, some post review games.
 * No model is involved; a parent can override a row on the Classwork page.
 */

const ASSESSMENT = /\b(tests?|quiz(?:zes)?|exams?|assessments?|summative|retake|reading check|mid-?term)\b/i;
const LESSON_WORK = /\b(notes?|guided notes|day \d+|warm[- ]?ups?|examples?)\b/i;
const PRACTICE = /\b(blooket|quizizz|kahoot|gimkit|quizlet|edpuzzle|ixl|practice|review game)\b/i;
const RESOURCE = /\b(surveys?|permission slips?|sign[- ]?ups?|agenda|welcome|contract|syllabus|dictionary|thesaurus|field trip)\b/i;
const RESOURCE_TOPIC = /\b(resources?|extension)\b/i;
const OPTIONAL = /\b(optional|extra credit)\b/i;

export type Categorised = { category: ClassworkCategory; optional: boolean };

export function categorize(item: { kind: ClassworkKind; title: string; topic: string | null; due_date: string | null; materials: ClassworkFile[] }): Categorised {
  const title = item.title;
  const optional = OPTIONAL.test(title);
  const is = (category: ClassworkCategory): Categorised => ({ category, optional });

  // A post on the Stream tab is what the teacher told the class that day.
  if (item.kind === "announcement") return is(RESOURCE.test(title) ? "resource" : "lesson");
  if (item.kind === "material") {
    if (PRACTICE.test(title)) return is("practice");
    if (RESOURCE.test(title) || RESOURCE_TOPIC.test(item.topic ?? "")) return is("resource");
    return is("lesson"); // what a teacher posts as material is, by default, what was taught
  }
  if (ASSESSMENT.test(title)) return is("assessment");
  if (RESOURCE.test(title)) return is("resource");
  // Work with a due date is work to hand in, whatever it is called.
  if (item.due_date) return is("assignment");
  if (LESSON_WORK.test(title)) return is("lesson");
  if (PRACTICE.test(title)) return is("practice");
  // Only photos attached and nothing due: pictures of the board.
  if (item.materials.length > 0 && item.materials.every((m) => /image|photo/i.test(m.kind ?? ""))) return is("lesson");
  return is("assignment");
}

export const CATEGORY_LABEL: Record<ClassworkCategory, string> = {
  assignment: "Assignment",
  assessment: "Test or quiz",
  lesson: "Lesson",
  practice: "Practice",
  resource: "Resource",
};

/** Homework is what has to be handed in by a date: it has a due date, or Classroom already calls it missing. */
export function isHomework(row: { kind: ClassworkKind; due_date: string | null; classroom_status: string | null; removed_at?: string | null }): boolean {
  if (row.kind === "material" || row.kind === "announcement" || row.removed_at) return false;
  return Boolean(row.due_date) || /missing/i.test(row.classroom_status ?? "");
}

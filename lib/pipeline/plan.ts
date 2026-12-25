import { addDays, daysBetween, isoWeek } from "@/lib/dates";
import { reviewDue } from "@/lib/mastery";
import { isClosed } from "@/lib/homework";
import { canPractise, selectionKey, setTitle, sizeFor } from "@/lib/practice/lessons";
import type { AssignmentRow, ClassworkFileRow, ClassworkRow, SetBuild, SetKind } from "@/lib/types";

export type PlannedSet = {
  plan_key: string;
  kind: SetKind;
  class_id: string;
  assignment_id: string | null;
  review_topic: string | null;
  title: string;
  target_date: string;
};

export type PlanInput = {
  today: string;
  activeClassIds: string[];
  assignments: (Pick<AssignmentRow, "id" | "class_id" | "title" | "due_date" | "type" | "status"> & Partial<Pick<AssignmentRow, "student_done_at" | "parent_mark">>)[];
  existingKeys: Set<string>;
  /** skills with the student's mastery, for spaced review */
  skills: { id: string; class_id: string; name: string; score: number; last_practiced_at: string | null }[];
};

/**
 * Decide which question sets should exist. Pure and keyed: the same input
 * always yields the same plan_keys, so running it twice plans nothing new.
 */
export function planSets(input: PlanInput): PlannedSet[] {
  const out: PlannedSet[] = [];
  const active = new Set(input.activeClassIds);
  const classesWithWork = new Set<string>();

  for (const a of input.assignments) {
    if (!active.has(a.class_id) || !a.due_date) continue;
    // done in Classroom, marked done by a parent, or dismissed as not needed: no practice set
    if (isClosed({ status: a.status, due_date: null, student_done_at: null, parent_mark: a.parent_mark ?? null }, input.today)) continue;
    const days = daysBetween(input.today, a.due_date);
    if (days < 0) continue;
    const isTest = a.type === "test";
    // tests: start review 5 days out. Everything else: anything due in the next 7 days.
    if (days > (isTest ? 5 : 7)) continue;
    classesWithWork.add(a.class_id);
    const key = isTest ? `test:${a.id}` : `asg:${a.id}`;
    if (input.existingKeys.has(key)) continue;
    out.push({
      plan_key: key,
      kind: isTest ? "test_review" : "assignment",
      class_id: a.class_id,
      assignment_id: a.id,
      review_topic: null,
      title: isTest ? `Test review: ${a.title}` : `Practice: ${a.title}`,
      target_date: a.due_date,
    });
  }

  // Spaced review of weak skills: at most one set per class per week, and only
  // when that class has no assignment practice competing for attention.
  const byClass = new Map<string, PlanInput["skills"]>();
  for (const s of input.skills) {
    if (!active.has(s.class_id) || !reviewDue(s.score, s.last_practiced_at, input.today)) continue;
    byClass.set(s.class_id, [...(byClass.get(s.class_id) ?? []), s]);
  }
  for (const [classId, weak] of byClass) {
    if (classesWithWork.has(classId)) continue;
    const key = `review:${classId}:${isoWeek(input.today)}`;
    if (input.existingKeys.has(key)) continue;
    const names = weak.sort((a, b) => a.score - b.score).slice(0, 4).map((s) => s.name);
    out.push({
      plan_key: key,
      kind: "spaced_review",
      class_id: classId,
      assignment_id: null,
      review_topic: names.join("; "),
      title: "Review: skills to strengthen",
      target_date: addDays(input.today, 2),
    });
  }
  return out;
}

export type PlannedLessonSet = { plan_key: string; kind: "lesson"; class_id: string; title: string; build: SetBuild; lesson_id: string };

/** A lesson is given this long for its files to be copied before a set is planned without them. */
const WAIT_FOR_FILES_DAYS = 2;

/**
 * A practice set for each new lesson. Only lessons first read on or after
 * `from` (older ones are written when the student asks), and only once the
 * lesson's files have their stored copies, since the set is written from them.
 */
export function planLessonSets(input: {
  today: string;
  from: string;
  activeClassIds: string[];
  lessons: ClassworkRow[];
  files: ClassworkFileRow[];
  /** lessons with an attachment that is still to be copied */
  waitingForFiles: Set<string>;
  existingKeys: Set<string>;
}): PlannedLessonSet[] {
  const active = new Set(input.activeClassIds);
  const out: PlannedLessonSet[] = [];
  for (const row of input.lessons) {
    if (!active.has(row.class_id) || row.category !== "lesson") continue;
    const seen = row.first_seen.slice(0, 10);
    if (seen < input.from) continue;
    if (input.waitingForFiles.has(row.id) && daysBetween(seen, input.today) < WAIT_FOR_FILES_DAYS) continue;
    if (!canPractise(row, input.files)) continue;
    const key = selectionKey([row.id]);
    if (input.existingKeys.has(key)) continue;
    const size = sizeFor(1);
    out.push({ plan_key: key, kind: "lesson", class_id: row.class_id, title: setTitle([row]), build: { size: size.size, parts: size.parts, est_usd: size.est_usd }, lesson_id: row.id });
  }
  return out;
}

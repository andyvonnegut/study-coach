import { addDays } from "@/lib/dates";
import type { AssignmentRow } from "@/lib/types";

/**
 * The one rule for whether a piece of homework is done. A row's `status` is
 * already settled from the gradebook first and Classroom second (`resolveStatus`
 * in lib/aspen/score.ts); the only thing added here is a parent's own mark.
 * The student cannot mark anything.
 *  - done:       the gradebook has a mark for it, Classroom shows it turned in or
 *                graded, or a parent marked it done
 *  - not_needed: a parent dismissed it (old, optional, excused)
 *  - missing:    Classroom calls it missing, or its due date has passed
 *  - todo:       everything else
 */
export type HomeworkState = "done" | "not_needed" | "missing" | "todo";

type Marks = Pick<AssignmentRow, "status" | "due_date" | "parent_mark" | "schoolwork">;

export function homeworkState(a: Marks, today: string): HomeworkState {
  const sw = a.schoolwork;
  if (sw && (sw.state !== "active" || !["assignment","assessment"].includes(sw.kind))) return "not_needed";
  if (a.parent_mark === "not_needed") return "not_needed";
  if (a.parent_mark === "done" || a.status === "submitted" || a.status === "graded") return "done";
  if (sw?.kind === "assessment" && sw.mode === "in_class" && a.due_date && a.due_date < today) return "not_needed";
  if ((a.status === "missing" && !(sw?.override && a.due_date && a.due_date >= today)) || (a.due_date !== null && a.due_date < today)) return "missing";
  return "todo";
}

/** Still something to do. */
export const isOpen = (a: Marks, today: string) => {
  const s = homeworkState(a, today);
  return s === "todo" || s === "missing";
};

/** Finished or dismissed: no practice set, no reminder. */
export const isClosed = (a: Marks, today: string) => !isOpen(a, today);

export const STATE_LABEL: Record<HomeworkState, string> = {
  done: "Done",
  not_needed: "Not needed",
  missing: "Missing",
  todo: "To do",
};

type Due = Pick<AssignmentRow, "due_date" | "due_time">;
const ORDER = (a: Due, b: Due) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
  (a.due_time ?? "99").localeCompare(b.due_time ?? "99");

/** The three lists every homework page shows. */
export function groupHomework<T extends Marks>(all: T[], today: string): { todo: T[]; missing: T[]; closed: T[] } {
  const todo: T[] = [];
  const missing: T[] = [];
  const closed: T[] = [];
  for (const a of all) {
    if (a.schoolwork?.state === "merged") continue;
    const s = homeworkState(a, today);
    (s === "missing" ? missing : s === "todo" ? todo : closed).push(a);
  }
  return { todo: todo.sort(ORDER), missing: missing.sort(ORDER).reverse(), closed: closed.sort(ORDER).reverse() };
}

/** Disjoint groups for Today, the full parent homework list and the daily email. */
export function parentHomework<T extends Marks>(all: T[], today: string) {
  const { todo, missing, closed } = groupHomework(all, today);
  const tomorrow = addDays(today, 1);
  const end = addDays(today, 7);
  const recent = addDays(today, -14);
  const dueToday: T[] = [], dueTomorrow: T[] = [], week: T[] = [], later: T[] = [], undated: T[] = [];
  for (const a of todo) {
    if (!a.due_date) undated.push(a);
    else if (a.due_date === today) dueToday.push(a);
    else if (a.due_date === tomorrow) dueTomorrow.push(a);
    else if (a.due_date <= end) week.push(a);
    else later.push(a);
  }
  return {
    missing: missing.filter((a) => !a.due_date || a.due_date >= recent),
    olderMissing: missing.filter((a) => a.due_date && a.due_date < recent),
    dueToday, dueTomorrow, week, later, undated, closed,
  };
}

export function parentStateLabel(a: AssignmentRow, today: string) {
  const state = homeworkState(a, today);
  if (state === "done") {
    if (a.status === "graded") return "Graded";
    if (a.status === "submitted") return "Submitted";
    return "Marked done by parent";
  }
  if (state === "missing" && a.status !== "missing") return "Overdue";
  return STATE_LABEL[state];
}

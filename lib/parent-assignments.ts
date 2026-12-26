import { addDays, prettyDate, prettyTime } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassworkRow } from "@/lib/types";

type Deadline = Pick<ClassworkRow, "id" | "due_date" | "due_time" | "removed_at">;

// A parent may have corrected the due date since the Classroom reading.
export function withDeadline(a: AssignmentRow, post?: Deadline | null): AssignmentRow {
  if (a.schoolwork?.time && a.due_date) return {...a,due_time:a.schoolwork.time};
  return a.due_date && post?.due_date === a.due_date && post.due_time && !post.removed_at
    ? { ...a, due_time: post.due_time } : a;
}

export function dueLabel(a: AssignmentRow, day = a.due_date && prettyDate(a.due_date)) {
  return day && a.due_time ? `${day} at ${prettyTime(a.due_time)}` : day;
}

export async function parentAssignments(weekFrom?: string) {
  const work = db().from("assignments").select("id, class_id, classwork_id, type, title, due_date, status, classroom_status, parent_mark, student_done_at, source_url, grade, note, schoolwork");
  if (weekFrom) work.gte("due_date", weekFrom).lte("due_date", addDays(weekFrom, 7));
  const [assignments, timed] = await Promise.all([
    work,
    db().from("classwork").select("id, due_date, due_time, removed_at").is("removed_at", null).not("due_time", "is", null),
  ]);
  const posts = new Map((must(timed, "deadlines") as Deadline[]).map((p) => [p.id, p]));
  return (must(assignments, "assignments") as AssignmentRow[]).map((a) => a.classwork_id ? withDeadline(a, posts.get(a.classwork_id)) : a);
}

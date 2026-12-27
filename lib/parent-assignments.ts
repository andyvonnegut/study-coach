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

/** A homework row with when Classroom saw it handed in. */
export type ParentAssignment = AssignmentRow & { turned_in_at?: string | null };

export async function parentAssignments(weekFrom?: string): Promise<ParentAssignment[]> {
  const work = db().from("assignments").select("id, class_id, classwork_id, type, title, due_date, status, classroom_status, parent_mark, source_url, grade, note, schoolwork, gradebook");
  if (weekFrom) work.gte("due_date", weekFrom).lte("due_date", addDays(weekFrom, 7));
  const [assignments, timed, handed] = await Promise.all([
    work,
    db().from("classwork").select("id, due_date, due_time, removed_at").is("removed_at", null).not("due_time", "is", null),
    db().from("classwork").select("id, turned_in_at").not("turned_in_at", "is", null),
  ]);
  const posts = new Map((must(timed, "deadlines") as Deadline[]).map((p) => [p.id, p]));
  const turnedIn = new Map((must(handed, "hand-ins") as Pick<ClassworkRow, "id" | "turned_in_at">[]).map((p) => [p.id, p.turned_in_at ?? null]));
  return (must(assignments, "assignments") as AssignmentRow[]).map((a) => a.classwork_id ? { ...withDeadline(a, posts.get(a.classwork_id)), turned_in_at: turnedIn.get(a.classwork_id) ?? null } : a);
}

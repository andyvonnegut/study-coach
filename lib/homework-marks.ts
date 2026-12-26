import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow } from "@/lib/types";

export type Mark = "parent_done" | "not_needed" | "parent_clear" | "parent_undo";

/** Record a parent's mark on a homework item and log it, so the daily email can say what was marked. The student cannot mark work done: that comes from Classroom. */
export async function markHomework(id: string, mark: Mark, day: string): Promise<AssignmentRow> {
  const now = new Date().toISOString();
  const patch: Partial<AssignmentRow> =
    mark === "parent_done" ? { parent_mark: "done", parent_mark_at: now }
    : mark === "not_needed" ? { parent_mark: "not_needed", parent_mark_at: now }
    // Undo a parent decision without clearing a checkmark the student left before those were retired.
    : mark === "parent_undo" ? { parent_mark: null, parent_mark_at: null }
    : { parent_mark: null, parent_mark_at: null, student_done_at: null };
  const row = must(await db().from("assignments").update(patch).eq("id", id).select("*").single(), "mark homework") as AssignmentRow;
  await db().from("homework_changes").insert({ assignment_id: row.id, class_id: row.class_id, day, kind: "marked", from_value: null, to_value: mark });
  return row;
}

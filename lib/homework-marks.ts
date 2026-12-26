import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow } from "@/lib/types";

export type Mark = "student_done" | "student_undone" | "parent_done" | "not_needed" | "parent_clear" | "parent_undo";

/** Record a manual mark on a homework item and log it, so the daily email can say who marked what. */
export async function markHomework(id: string, mark: Mark, day: string): Promise<AssignmentRow> {
  const now = new Date().toISOString();
  const patch: Partial<AssignmentRow> =
    mark === "student_done" ? { student_done_at: now }
    : mark === "student_undone" ? { student_done_at: null }
    : mark === "parent_done" ? { parent_mark: "done", parent_mark_at: now }
    : mark === "not_needed" ? { parent_mark: "not_needed", parent_mark_at: now }
    // Undo a parent decision without clearing the student's own checkmark.
    : mark === "parent_undo" ? { parent_mark: null, parent_mark_at: null }
    : { parent_mark: null, parent_mark_at: null, student_done_at: null };
  const row = must(await db().from("assignments").update(patch).eq("id", id).select("*").single(), "mark homework") as AssignmentRow;
  await db().from("homework_changes").insert({ assignment_id: row.id, class_id: row.class_id, day, kind: "marked", from_value: null, to_value: mark });
  return row;
}

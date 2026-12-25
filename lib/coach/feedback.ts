import { db, must } from "@/lib/supabase/admin";
import type { WorkFeedbackRow } from "./schema";

/** The newest feedback on the whole piece of work for each classwork item, leaving out copies that had no work in them yet. Checks of single answers stay on the work page. */
export async function latestFeedback(classworkIds: string[]): Promise<Map<string, WorkFeedbackRow>> {
  const out = new Map<string, WorkFeedbackRow>();
  for (let i = 0; i < classworkIds.length; i += 200) {
    const rows = must(await db().from("work_feedback").select("*").in("classwork_id", classworkIds.slice(i, i + 200)).neq("state", "blank").order("created_at", { ascending: false }), "feedback") as WorkFeedbackRow[];
    for (const r of rows) if (!r.question_id && !out.has(r.classwork_id)) out.set(r.classwork_id, r);
  }
  return out;
}

/** Feedback written since a moment, newest first, one per item. */
export async function feedbackSince(since: string): Promise<WorkFeedbackRow[]> {
  const rows = must(await db().from("work_feedback").select("*").gte("created_at", since).neq("state", "blank").order("created_at", { ascending: false }), "feedback") as WorkFeedbackRow[];
  const seen = new Set<string>();
  return rows.filter((r) => !r.question_id && !seen.has(r.classwork_id) && Boolean(seen.add(r.classwork_id)));
}

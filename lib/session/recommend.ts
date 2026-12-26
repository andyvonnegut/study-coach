import { currentVersions } from "@/lib/practice/replacement";
import { db, must } from "@/lib/supabase/admin";
import type { QuestionSetRow, SessionRow } from "@/lib/types";

/** Today's set: the ready set with the nearest target date that he has not finished. */
export async function recommendedSets(studentId: string | null): Promise<{ set: QuestionSetRow; active: SessionRow | null }[]> {
  const sets = must(await db().from("question_sets").select("*").eq("status", "ready").order("target_date"), "ready sets") as QuestionSetRow[];
  if (!sets.length) return [];
  const sessions = studentId
    ? (must(await db().from("sessions").select("*").eq("student_id", studentId).in("set_id", sets.map((s) => s.id)), "sessions") as SessionRow[])
    : [];
  // Sets for dated work first, soonest first; then sets made from lessons, newest first.
  sets.sort((a, b) => (a.target_date && b.target_date ? a.target_date.localeCompare(b.target_date) : a.target_date ? -1 : b.target_date ? 1 : b.created_at.localeCompare(a.created_at)));
  return currentVersions(sets, sessions, false)
    .filter((s) => !sessions.some((x) => x.set_id === s.id && x.state === "finished"))
    .map((set) => ({ set, active: sessions.find((x) => x.set_id === set.id && x.state === "active") ?? null }));
}

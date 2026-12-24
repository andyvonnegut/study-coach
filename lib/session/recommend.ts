import { db, must } from "@/lib/supabase/admin";
import type { QuestionSetRow, SessionRow } from "@/lib/types";

/** Today's set: the ready set with the nearest target date that he has not finished. */
export async function recommendedSets(studentId: string | null): Promise<{ set: QuestionSetRow; active: SessionRow | null }[]> {
  const sets = must(await db().from("question_sets").select("*").eq("status", "ready").order("target_date"), "ready sets") as QuestionSetRow[];
  if (!sets.length) return [];
  const sessions = studentId
    ? (must(await db().from("sessions").select("*").eq("student_id", studentId).in("set_id", sets.map((s) => s.id)), "sessions") as SessionRow[])
    : [];
  return sets
    .filter((s) => !sessions.some((x) => x.set_id === s.id && x.state === "finished"))
    .map((set) => ({ set, active: sessions.find((x) => x.set_id === set.id && x.state === "active") ?? null }));
}

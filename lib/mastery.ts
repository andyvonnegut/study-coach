import { db, must } from "@/lib/supabase/admin";
import type { MasteryRow, SkillRow, Verdict } from "@/lib/types";
import { daysBetween } from "@/lib/dates";

/** Simple exponential moving average on a 0–1 scale. New skills start at 0.5. */
export function nextScore(old: number, outcome: number): number {
  const v = old + 0.3 * (outcome - old);
  return Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
}

/** How much credit an attempt earns: right with no help is 1, right after hints is less. */
export function outcomeValue(verdict: Verdict, hintLevel: number, tries: number): number | null {
  if (verdict === "unclear") return null;
  if (verdict === "incorrect") return 0;
  if (verdict === "partial") return 0.4;
  const hintPenalty = [0, 0.15, 0.3, 0.45][Math.min(3, Math.max(0, hintLevel))];
  const tryPenalty = Math.min(0.2, Math.max(0, tries - 1) * 0.1);
  return Math.max(0.4, 1 - hintPenalty - tryPenalty);
}

/** Spaced review: weaker skills come back sooner. */
export function reviewDue(score: number, lastPracticed: string | null, today: string): boolean {
  if (score >= 0.8 || !lastPracticed) return false;
  const gap = score < 0.4 ? 2 : score < 0.6 ? 4 : 7;
  return daysBetween(lastPracticed.slice(0, 10), today) >= gap;
}

export async function recordMastery(studentId: string, skillId: string, outcome: number): Promise<MasteryRow> {
  const existing = await db().from("mastery").select("*").eq("student_id", studentId).eq("skill_id", skillId).maybeSingle();
  const now = new Date().toISOString();
  if (existing.data) {
    const row = existing.data as MasteryRow;
    const patch = { score: nextScore(row.score, outcome), attempts: row.attempts + 1, last_practiced_at: now };
    await db().from("mastery").update(patch).eq("student_id", studentId).eq("skill_id", skillId);
    return { ...row, ...patch };
  }
  const row = { student_id: studentId, skill_id: skillId, score: nextScore(0.5, outcome), attempts: 1, last_practiced_at: now };
  await db().from("mastery").insert(row);
  return row;
}

export type ClassPerformance = {
  skills: (SkillRow & { mastery: MasteryRow | null })[];
  misconceptions: { text: string; count: number }[];
  attemptsSince: number;
  text: string;
};

/** Mastery and recurring mistakes for one class, for prompts and the parent's progress page. */
export async function classPerformance(classId: string, studentId: string | null, sinceIso: string | null): Promise<ClassPerformance> {
  const skills = must(await db().from("skills").select("*").eq("class_id", classId).order("name"), "skills") as SkillRow[];
  const mastery = studentId
    ? (must(await db().from("mastery").select("*").eq("student_id", studentId), "mastery") as MasteryRow[])
    : [];
  const sets = must(await db().from("question_sets").select("id").eq("class_id", classId), "sets") as { id: string }[];
  let attempts: { misconception: string | null; verdict: Verdict; created_at: string }[] = [];
  if (studentId && sets.length) {
    const questions = must(await db().from("questions").select("id").in("set_id", sets.map((s) => s.id)), "questions") as { id: string }[];
    if (questions.length) {
      attempts = must(
        await db()
          .from("attempts")
          .select("misconception, verdict, created_at")
          .eq("student_id", studentId)
          .in("question_id", questions.map((q) => q.id))
          .order("created_at", { ascending: false })
          .limit(300),
        "attempts",
      ) as typeof attempts;
    }
  }
  const counts = new Map<string, number>();
  for (const a of attempts) {
    const m = a.misconception?.trim();
    if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  const misconceptions = [...counts.entries()].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count).slice(0, 8);
  const withMastery = skills.map((s) => ({ ...s, mastery: mastery.find((m) => m.skill_id === s.id) ?? null }));
  const practiced = withMastery.filter((s) => s.mastery);
  const text = [
    practiced.length
      ? "Mastery by skill (0-1):\n" + practiced.map((s) => `- ${s.name}: ${s.mastery!.score.toFixed(2)} over ${s.mastery!.attempts} attempts`).join("\n")
      : "",
    misconceptions.length ? "Recurring mistakes:\n" + misconceptions.map((m) => `- ${m.text} (${m.count}x)`).join("\n") : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    skills: withMastery,
    misconceptions,
    attemptsSince: sinceIso ? attempts.filter((a) => a.created_at > sinceIso).length : attempts.length,
    text,
  };
}

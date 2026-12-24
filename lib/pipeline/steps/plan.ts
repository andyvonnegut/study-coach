import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, MasteryRow, SkillRow } from "@/lib/types";
import { planSets } from "../plan";
import type { StepContext, StepResult } from "../types";

export async function planStep(ctx: StepContext): Promise<StepResult> {
  const classes = must(await db().from("classes").select("*").eq("active", true), "classes") as ClassRow[];
  const assignments = must(await db().from("assignments").select("id, class_id, title, due_date, type, status, parent_mark").gte("due_date", ctx.today), "assignments") as AssignmentRow[];
  const existing = must(await db().from("question_sets").select("plan_key"), "sets") as { plan_key: string }[];
  const skills = must(await db().from("skills").select("*"), "skills") as SkillRow[];
  const mastery = ctx.studentId
    ? (must(await db().from("mastery").select("*").eq("student_id", ctx.studentId), "mastery") as MasteryRow[])
    : [];
  const planned = planSets({
    today: ctx.today,
    activeClassIds: classes.map((c) => c.id),
    assignments,
    existingKeys: new Set(existing.map((e) => e.plan_key)),
    skills: mastery.flatMap((m) => {
      const s = skills.find((k) => k.id === m.skill_id);
      return s ? [{ id: s.id, class_id: s.class_id, name: s.name, score: m.score, last_practiced_at: m.last_practiced_at }] : [];
    }),
  });
  const result: StepResult = { counts: { planned: 0 }, errors: [], more: false };
  for (const p of planned) {
    const { error } = await db().from("question_sets").insert({ ...p, status: "draft" });
    if (error) {
      if (!/duplicate|unique/i.test(error.message)) result.errors.push(`${p.title}: ${error.message}`);
    } else result.counts.planned++;
  }
  return result;
}

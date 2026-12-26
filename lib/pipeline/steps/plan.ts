import { homeworkState } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import { missingFiles } from "@/lib/ingest/classwork-files";
import type { AssignmentRow, ClassRow, ClassworkFileRow, ClassworkRow, MasteryRow, SkillRow } from "@/lib/types";
import { planLessonSets, planSets } from "../plan";
import type { StepContext, StepResult } from "../types";

export async function planStep(ctx: StepContext): Promise<StepResult> {
  const classes = must(await db().from("classes").select("*").eq("active", true), "classes") as ClassRow[];
  const assignments = must(await db().from("assignments").select("id, class_id, title, due_date, type, status, parent_mark, student_done_at, schoolwork").gte("due_date", ctx.today), "assignments") as AssignmentRow[];
  const existing = must(await db().from("question_sets").select("plan_key,assignment_id"), "sets") as { plan_key: string; assignment_id:string|null }[];
  const skills = must(await db().from("skills").select("*"), "skills") as SkillRow[];
  const mastery = ctx.studentId
    ? (must(await db().from("mastery").select("*").eq("student_id", ctx.studentId), "mastery") as MasteryRow[])
    : [];
  const planned = planSets({
    today: ctx.today,
    activeClassIds: classes.map((c) => c.id),
    assignments: assignments.filter(a=>homeworkState(a,ctx.today)!=="not_needed" && !existing.some(e=>e.assignment_id===a.id)),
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

  // New lessons: one practice set each.
  const settings = (await db().from("settings").select("lesson_sets_from").eq("id", 1).maybeSingle()).data as { lesson_sets_from?: string | null } | null;
  const from = settings?.lesson_sets_from;
  if (from && classes.length) {
    const lessons = must(
      await db().from("classwork").select("*").in("class_id", classes.map((c) => c.id)).eq("category", "lesson").gte("first_seen", from).is("removed_at", null),
      "new lessons",
    ) as ClassworkRow[];
    const fresh = lessons.filter((l) => !existing.some((e) => e.plan_key === `lesson:${l.id}`));
    if (fresh.length) {
      const files = must(await db().from("classwork_files").select("*").in("classwork_id", fresh.map((l) => l.id)), "lesson files") as ClassworkFileRow[];
      const waiting = new Set((await missingFiles()).filter((w) => !w.own).map((w) => w.classwork_id));
      const sets = planLessonSets({ today: ctx.today, from, activeClassIds: classes.map((c) => c.id), lessons: fresh, files, waitingForFiles: waiting, existingKeys: new Set(existing.map((e) => e.plan_key)) });
      result.counts.lessons = 0;
      for (const { lesson_id, ...set } of sets) {
        const { data, error } = await db().from("question_sets").insert({ ...set, status: "draft" }).select("id").single();
        if (error || !data) {
          if (!/duplicate|unique/i.test(error?.message ?? "")) result.errors.push(`${set.title}: ${error?.message ?? "not stored"}`);
          continue;
        }
        must(await db().from("question_set_lessons").insert({ set_id: (data as { id: string }).id, classwork_id: lesson_id }).select("set_id"), "set lesson");
        result.counts.lessons++;
      }
    }
  }
  return result;
}

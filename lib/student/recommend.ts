import { addDays } from "@/lib/dates";
import { recommendedSets } from "@/lib/session/recommend";
import { studentWorkload, type StudentWorkload } from "./workload";

/** Only a suggestion for Today. The full library and existing sessions stay intact. */
export async function studentPractice(studentId: string, work: StudentWorkload) {
  const classes = new Map(work.classes.filter((c) => c.active).map((c) => [c.id, c.name]));
  const open = new Map(work.due.map((task) => [task.id, task]));
  const tomorrow = addDays(work.today, 1);
  const nextWeek = addDays(work.today, 7);
  const sets = await recommendedSets(studentId);
  return sets.flatMap(({ set, active }) => {
    const className = classes.get(set.class_id);
    if (!className) return [];
    const task = set.assignment_id ? open.get(set.assignment_id) : undefined;
    // Use the teacher's current deadline. A generated target can be obsolete,
    // or just a suggested day for reviewing a skill.
    if (set.assignment_id || set.kind === "assignment" || set.kind === "test_review") {
      if (!task?.date || task.ready || task.date > nextWeek) return [];
    } else if (!active && set.target_date && set.target_date < work.today) return [];
    const test = task?.assignment?.type === "test" || task?.assignment?.type === "quiz";
    const rank = task?.date && task.date <= tomorrow ? 0 : active ? 1 : test ? 2 : task ? 3 : set.kind === "spaced_review" ? 4 : 5;
    return [{
      id: set.id, title: set.title, className, rank, active: Boolean(active),
      href: `/practice/start?set=${set.id}`,
      reason: task?.dueLabel ?? (set.kind === "spaced_review" ? "Skills review" : "Extra practice"),
      date: task?.date ?? null, test, created: set.created_at,
    }];
  }).sort((a, b) => a.rank - b.rank || (a.date ?? "").localeCompare(b.date ?? "") ||
    Number(b.active) - Number(a.active) || Number(b.test) - Number(a.test) || b.created.localeCompare(a.created));
}

/** Use the student's ranked list for parent previews too, without loading personal plans. */
export async function practicePreviews(...args: Parameters<typeof studentWorkload>) {
  const work = await studentWorkload(...args);
  return studentPractice(args[0].id, work);
}

import { addDays } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow } from "@/lib/types";
import type { StudentWorkload } from "./workload";

export type PlanItem = {
  id: string | null;
  title: string;
  class_id: string | null;
  due_date: string | null;
  completed: boolean;
  assignment_id: string | null;
  step_key: string | null;
};

const project = [
  ["outline", 5, "Read the directions and make an outline"],
  ["gather", 4, "Gather the materials or sources"],
  ["draft", 3, "Make a first draft"],
  ["review", 1, "Check the draft against the directions"],
] as const;
const review = [
  ["topics", 4, "List the topics and choose one to review"],
  ["practice", 2, "Try a few practice questions"],
  ["recap", 1, "Review the questions that felt hard"],
] as const;

export function suggestedSteps(type: AssignmentRow["type"]) {
  return type === "project" ? project : type === "test" || type === "quiz" ? review : [];
}

export async function readPlan(studentId: string, work: Pick<StudentWorkload, "due" | "today">) {
  const rows = must(await db().from("student_tasks").select("id,title,class_id,due_date,completed,assignment_id,step_key")
    .eq("student_id", studentId).order("created_at"), "student tasks") as PlanItem[];
  const tasks = rows.filter((r) => !r.assignment_id);
  const steps: PlanItem[] = [];
  for (const task of work.due) {
    const a = task.assignment;
    if (!a?.due_date) continue;
    const ahead = a.due_date > addDays(work.today, 14);
    // Only show the most recent unstarted suggestion if the assignment arrived late.
    // Always keep steps that the student has explicitly moved or checked.
    let offeredToday = false;
    for (const [key, days, title] of [...suggestedSteps(a.type)].reverse()) {
      const saved = rows.find((r) => r.assignment_id === a.id && r.step_key === key);
      if (saved) {
        const date = saved.due_date && saved.due_date <= a.due_date ? saved.due_date : a.due_date;
        steps.push({ ...saved, due_date: date });
        if (date === work.today || addDays(a.due_date, -days) <= work.today) offeredToday = true;
        continue;
      }
      if (ahead) continue;
      let date = addDays(a.due_date, -days);
      if (date <= work.today) {
        if (offeredToday || a.due_date === work.today) continue;
        offeredToday = true;
        date = work.today;
      }
      steps.push({ id: null, title, class_id: a.class_id, due_date: date, completed: false, assignment_id: a.id, step_key: key });
    }
  }
  const byDate = (a: PlanItem, b: PlanItem) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999");
  return { tasks: tasks.sort(byDate), steps: steps.sort(byDate) };
}

/** Keep the first action and counts in the daily reminder in sync with Today. */
export function todayPriorities(work: StudentWorkload, plan: Awaited<ReturnType<typeof readPlan>>) {
  const { today, due, pending, catchUp } = work;
  const items = [...plan.tasks, ...plan.steps].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  const open = items.filter((item) => !item.completed);
  const planned = open.some((item) => item.due_date && item.due_date <= today);
  const next = planned && work.next?.date !== today && !catchUp.length ? null : work.next;
  const todayCount = due.filter((t) => t.date === today).length + plan.tasks.filter((t) => !t.completed && t.due_date === today).length;
  const reason = next && next === catchUp[0] ? "Catch up" : next?.date === today ? "Start here" : next?.date ? "Get ahead" : "Open worksheet";
  const summary = [todayCount ? `${todayCount} due today` : work.stale ? "No deadlines listed for today" : "Nothing due today", catchUp.length && `${catchUp.length} to catch up`, pending.length && `${pending.length} to confirm`].filter(Boolean).join(" · ");
  return { items, open, planned, next, summary, reason };
}

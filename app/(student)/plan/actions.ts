"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePage } from "@/lib/auth";
import { localDate } from "@/lib/dates";
import { homeworkState } from "@/lib/homework";
import { suggestedSteps } from "@/lib/student/plan";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow } from "@/lib/types";

type State = { ok: boolean; message: string } | null;
const uuid = z.string().uuid();
const personal = z.object({
  title: z.string().trim().min(1).max(180),
  class_id: uuid.nullable(),
  due_date: z.iso.date().nullable(),
});
const fail = (message: string) => ({ ok: false, message });

/** Editing personal plans is deliberately separate from changing homework marks. */
export async function changePlan(_prev: State, form: FormData): Promise<State> {
  const profile = await requirePage("student");
  const owner = profile.id;
  const op = form.get("op");
  const id = form.get("id");
  const date = form.get("due_date") || null;
  const completed = form.get("completed") === "1";
  const table = () => db().from("student_tasks");
  const known = () => fail("That task has changed. Refresh and try again.");
  try {
    if (op === "step") {
      const assignment = uuid.safeParse(form.get("assignment_id"));
      if (!assignment.success || !z.iso.date().safeParse(date).success) return fail("Pick a day for this step.");
      const work = (await db().from("assignments").select("*").eq("id", assignment.data).maybeSingle()).data as AssignmentRow | null;
      if (!work?.due_date || homeworkState(work, localDate(profile.timezone)) !== "todo") return known();
      const step = suggestedSteps(work.type).find(([key]) => key === form.get("step_key"));
      if (!step) return known();
      if (String(date) > work.due_date) return fail("Pick a day on or before the deadline.");
      const data = { due_date: date, completed, title: step[2], class_id: work.class_id };
      const where = { student_id: owner, assignment_id: work.id, step_key: step[0] };
      const current = must(await table().select("id").eq("student_id", owner).eq("assignment_id", work.id).eq("step_key", step[0]).maybeSingle()) as { id: string } | null;
      if (current) must(await table().update(data).eq("id", current.id).eq("student_id", owner).select("id").single());
      else must(await table().insert({ ...where, ...data }).select("id").single());
    } else {
      if (op !== "add" && !uuid.safeParse(id).success) return known();
      if (op === "toggle") {
        must(await table().update({ completed }).eq("student_id", owner).eq("id", id).is("assignment_id", null).select("id").single());
      } else if (op === "delete") {
        must(await table().delete().eq("student_id", owner).eq("id", id).is("assignment_id", null).select("id").single());
      } else if (op === "add" || op === "edit") {
        const task = personal.safeParse({ title: form.get("title"), class_id: form.get("class_id") || null, due_date: date });
        if (!task.success) return fail("Enter a task of up to 180 characters and check the date and class.");
        if (op === "add") must(await table().insert({ ...task.data, student_id: owner, completed: false, assignment_id: null, step_key: null }).select("id").single());
        else must(await table().update(task.data).eq("student_id", owner).eq("id", id).is("assignment_id", null).select("id").single());
      } else return known();
    }
  } catch {
    return fail("Couldn’t save that change. Refresh and try again.");
  }
  revalidatePath("/");
  return { ok: true, message: op === "add" ? "Task added." : "Plan updated." };
}

"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePage } from "@/lib/auth";
import { localDate } from "@/lib/dates";
import { markHomework } from "@/lib/homework-marks";

/** Student marks are reversible until Classroom or a parent confirms submission. */
export async function tickHomework(form: FormData) {
  const profile = await requirePage("student");
  const id = z.string().uuid().parse(String(form.get("id")));
  await markHomework(id, form.get("done") === "1" ? "student_done" : "student_undone", localDate(profile.timezone));
  revalidatePath("/", "layout");
}

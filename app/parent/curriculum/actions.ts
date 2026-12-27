"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { HttpError, requirePage } from "@/lib/auth";
import { categorize } from "@/lib/classroom/category";
import { localDate } from "@/lib/dates";
import { classifyLlmError, friendlyLlmMessage } from "@/lib/llm-errors";
import { assignPractice, loadAssignable, unassign } from "@/lib/practice/assign";
import { pickLessons } from "@/lib/practice/pick";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkRow, Profile } from "@/lib/types";

/** Everything on the Curriculum page up to now has been looked at: the "New" badges start over. */
export async function markClassworkSeen() {
  const profile = await requirePage("parent");
  must(await db().from("profiles").update({ classwork_seen_at: new Date().toISOString() }).eq("id", profile.id).select("id"), "mark seen");
  revalidatePath("/parent", "layout");
}

/** A parent says what an item is. The choice sticks across later reads of Classroom; "auto" hands it back to the rules. */
export async function setClassworkCategory(form: FormData) {
  await requirePage("parent");
  const id = z.string().uuid().parse(String(form.get("id") ?? ""));
  const choice = z.enum(["auto", "assignment", "assessment", "lesson", "practice", "resource"]).parse(String(form.get("category") ?? ""));
  if (choice === "auto") {
    const row = must(await db().from("classwork").select("*").eq("id", id).single(), "classwork") as ClassworkRow;
    const { category, optional } = categorize(row);
    must(await db().from("classwork").update({ category, optional, category_locked: false }).eq("id", id).select("id"), "category");
  } else {
    must(await db().from("classwork").update({ category: choice, category_locked: true }).eq("id", id).select("id"), "category");
  }
  revalidatePath("/parent", "layout");
}

async function theStudent(): Promise<Profile | null> {
  return (must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[])[0] ?? null;
}

const PickInput = z.object({ text: z.string().trim().min(1).max(1000), classId: z.string().uuid().nullable() });

/**
 * The chat box on the Curriculum page: the parent's words and the list of
 * lessons go to the model, which answers with the lessons to tick. Nothing is
 * assigned here.
 */
export async function pickForMe(text: string, classId: string | null): Promise<{ ids: string[]; reply: string } | { error: string }> {
  const profile = await requirePage("parent");
  const input = PickInput.safeParse({ text, classId });
  if (!input.success) return { error: "Say what to practise, in up to 1,000 characters." };
  const student = await theStudent();
  const today = localDate(student?.timezone ?? profile.timezone);
  try {
    return await pickLessons(input.data.text, await loadAssignable(input.data.classId, today), today);
  } catch (e) {
    console.error(e);
    return { error: friendlyLlmMessage(classifyLlmError(e).code, "parent") };
  }
}

const CreateInput = z.object({ lessons: z.array(z.string().uuid()).min(1).max(500), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

/**
 * The parent confirmed: assign practice on the ticked lessons, due on a day.
 * Lessons of several classes become one set a class. `problems` names what
 * could not be assigned; everything else was.
 */
export async function createPractice(lessons: string[], due: string): Promise<{ made: number; problems: string[] }> {
  const profile = await requirePage("parent");
  const input = CreateInput.safeParse({ lessons, due });
  if (!input.success || Number.isNaN(Date.parse(`${due}T12:00:00Z`))) return { made: 0, problems: ["Pick at least one lesson and a due date."] };
  const student = await theStudent();
  if (!student) return { made: 0, problems: ["The student has not signed in yet, so there is no one to assign practice to."] };
  if (input.data.due < localDate(student.timezone)) return { made: 0, problems: ["The due date has already passed. Pick today or later."] };

  const ids = [...new Set(input.data.lessons)];
  const rows = must(await db().from("classwork").select("id, class_id").in("id", ids), "lessons") as Pick<ClassworkRow, "id" | "class_id">[];
  if (rows.length !== ids.length) return { made: 0, problems: ["One of those lessons isn't in Classroom any more. Reload the page and pick again."] };
  const classes = must(await db().from("classes").select("id, name"), "classes") as Pick<ClassRow, "id" | "name">[];
  let made = 0;
  const problems: string[] = [];
  for (const classId of [...new Set(rows.map((r) => r.class_id))]) {
    const name = classes.find((c) => c.id === classId)?.name ?? "A class";
    try {
      await assignPractice(profile, student, rows.filter((r) => r.class_id === classId).map((r) => r.id), input.data.due);
      made++;
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      problems.push(`${name}: ${e instanceof HttpError ? e.message : "practice could not be created. Try again."}`);
    }
  }
  revalidatePath("/parent", "layout");
  revalidatePath("/", "layout");
  return { made, problems };
}

/** Take assigned practice off the student's list. The set itself stays in his library. */
export async function unassignPractice(form: FormData) {
  await requirePage("parent");
  await unassign(z.string().uuid().parse(String(form.get("id") ?? "")));
  revalidatePath("/parent", "layout");
  revalidatePath("/", "layout");
}

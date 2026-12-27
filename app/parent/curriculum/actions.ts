"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePage } from "@/lib/auth";
import { categorize } from "@/lib/classroom/category";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkRow } from "@/lib/types";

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

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEFAULT_PREFS, requirePage } from "@/lib/auth";
import { sendDailyUpdate } from "@/lib/daily";
import { localDate } from "@/lib/dates";
import { emailProvider } from "@/lib/email";
import { markHomework } from "@/lib/homework-marks";
import { lessonIdsOf } from "@/lib/practice/lessons";
import { dedupeKey } from "@/lib/ingest/dedupe";
import { mergeClasses } from "@/lib/ingest/merge";
import { latestContext } from "@/lib/pipeline/steps/refine";
import { draftFromAuthored, authoredFromRows } from "@/lib/questions/authored";
import { staticChecks } from "@/lib/questions/verify";
import { AssignmentStatusEnum, AssignmentTypeEnum, ContextDocSchema } from "@/lib/schemas";
import { db, must } from "@/lib/supabase/admin";
import type { AnswerKey } from "@/lib/grading/compare";
import type { AssignmentRow, ClassRow, Profile, QuestionRow, QuestionSecretsRow, QuestionSetRow, SessionRow, SkillRow } from "@/lib/types";

export type ActionState = { ok: boolean; message: string } | null;

const done = (message: string): ActionState => ({ ok: true, message });
const fail = (message: string): ActionState => ({ ok: false, message });
const str = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
const DateOrEmpty = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]);

// ---------- assignments ----------

export async function saveAssignment(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const parsed = z
    .object({ id: z.string().uuid(), title: z.string().min(1).max(300), description: z.string().max(5000), due_date: DateOrEmpty, type: AssignmentTypeEnum, status: AssignmentStatusEnum, class_id: z.string().uuid() })
    .safeParse({ id: str(form, "id"), title: str(form, "title"), description: str(form, "description"), due_date: str(form, "due_date"), type: str(form, "type"), status: str(form, "status"), class_id: str(form, "class_id") });
  if (!parsed.success) return fail("Check the title and date.");
  const a = parsed.data;
  const current = must(await db().from("assignments").select("*").eq("id", a.id).single(), "assignment") as AssignmentRow;
  const due = a.due_date || null;
  const key = dedupeKey({ class_id: a.class_id, title: a.title, due_date: due, source_url: current.source_url });
  const clash = must(await db().from("assignments").select("id").eq("dedupe_key", key).neq("id", a.id).limit(1), "clash") as { id: string }[];
  if (clash.length) return fail("Another assignment in that class already has this title and date.");
  must(
    await db().from("assignments").update({ title: a.title, description: a.description, due_date: due, type: a.type, status: a.status, class_id: a.class_id, dedupe_key: key, parent_edited: true, updated_at: new Date().toISOString() }).eq("id", a.id).select("id"),
    "save assignment",
  );
  revalidatePath("/parent", "layout");
  return done("Saved.");
}

export async function deleteAssignment(form: FormData) {
  await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  // Practice written for it is retired rather than left pointing at nothing.
  await db().from("question_sets").update({ status: "retired", assignment_id: null }).eq("assignment_id", id);
  must(await db().from("assignments").delete().eq("id", id).select("id"), "delete assignment");
  revalidatePath("/parent", "layout");
  if (form.get("detail")) redirect("/parent/homework");
}

// ---------- classes and context ----------

export async function saveClass(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  const name = str(form, "name");
  if (!name) return fail("The class needs a name.");
  const before = must(await db().from("classes").select("*").eq("id", id).single(), "class") as ClassRow;
  const active = form.get("active") === "on";
  const { error } = await db().from("classes").update({ name, teacher: str(form, "teacher") || null, subject: str(form, "subject") || null, active }).eq("id", id);
  if (error) return fail(/duplicate|unique/i.test(error.message) ? "Another class already has that name." : "Could not save.");
  if (active && !before.active) {
    // Imports that arrived while the class was off get processed on the next run.
    await db().from("imports").update({ status: "pending" }).eq("class_id", id).eq("status", "skipped");
  }
  revalidatePath("/parent", "layout");
  return done(active && !before.active ? "Saved. Its waiting imports will be read on the next run." : "Saved.");
}

export async function createClass(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const name = str(form, "name").replace(/\s+/g, " ");
  if (!name) return fail("Enter a class name.");
  const { error } = await db().from("classes").insert({ name, teacher: str(form, "teacher") || null, active: true });
  if (error) return fail(/duplicate|unique/i.test(error.message) ? "That class already exists." : "Could not create the class.");
  revalidatePath("/parent", "layout");
  return done("Class added.");
}

const ContextForm = z.object({
  class_id: z.string().uuid(),
  doc: ContextDocSchema,
  pinned: z.array(z.string().min(1).max(500)).max(50),
  note: z.string().max(500),
});

/** Parent edits never overwrite: they create the next version, like the model's refinements do. */
export async function saveContext(input: z.infer<typeof ContextForm>): Promise<ActionState> {
  await requirePage("parent");
  const parsed = ContextForm.safeParse(input);
  if (!parsed.success) return fail("Some of that couldn't be saved. Check the dates (YYYY-MM-DD).");
  const { class_id, doc, pinned, note } = parsed.data;
  const prev = await latestContext(class_id);
  const cls = must(await db().from("classes").select("*").eq("id", class_id).single(), "class") as ClassRow;
  const docChanged = !prev || JSON.stringify(prev.doc) !== JSON.stringify(doc);
  const pinsChanged = JSON.stringify(cls.pinned_facts ?? []) !== JSON.stringify(pinned);
  if (!docChanged && !pinsChanged) return done("Nothing changed.");
  must(await db().from("classes").update({ pinned_facts: pinned }).eq("id", class_id).select("id"), "save pins");
  must(
    await db().from("class_context").insert({
      class_id,
      version: (prev?.version ?? 0) + 1,
      doc,
      pinned,
      unsure: prev?.unsure ?? [],
      change_note: note || (docChanged ? "Edited by parent." : "Pinned facts changed by parent."),
      trigger: "parent",
    }).select("id").single(),
    "save context",
  );
  revalidatePath(`/parent/classes/${class_id}`);
  return done(`Saved as version ${(prev?.version ?? 0) + 1}.`);
}

// ---------- question sets ----------

async function loadSet(id: string): Promise<QuestionSetRow> {
  return must(await db().from("question_sets").select("*").eq("id", id).single(), "set") as QuestionSetRow;
}

export async function approveSet(form: FormData) {
  await requirePage("parent");
  const set = await loadSet(z.string().uuid().parse(str(form, "id")));
  const verified = must(await db().from("questions").select("id").eq("set_id", set.id).eq("verification_status", "verified").eq("flagged", false).eq("is_spare", false), "count") as unknown[];
  if (verified.length) await db().from("question_sets").update({ status: "ready", needs_parent_review: false }).eq("id", set.id);
  revalidatePath("/parent", "layout");
}

export async function retireSet(form: FormData) {
  await requirePage("parent");
  const set = await loadSet(z.string().uuid().parse(str(form, "id")));
  await db().from("question_sets").update({ status: "retired", needs_parent_review: false }).eq("id", set.id);
  await db().from("sessions").update({ state: "abandoned" }).eq("set_id", set.id).eq("state", "active");
  revalidatePath("/parent", "layout");
}

/** Retire this set and queue a fresh one with the parent's note; the next run writes and verifies it. */
export async function regenerateSet(form: FormData) {
  await requirePage("parent");
  const set = await loadSet(z.string().uuid().parse(str(form, "id")));
  const note = str(form, "note").slice(0, 1000);
  const planKey = set.plan_key.split("#")[0];
  must(await db().from("question_sets").update({ status: "retired", needs_parent_review: false, plan_key: `${planKey}#retired-${Date.now()}` }).eq("id", set.id).select("id"), "retire");
  await db().from("sessions").update({ state: "abandoned" }).eq("set_id", set.id).eq("state", "active");
  const fresh = must(
    await db().from("question_sets").insert({
      class_id: set.class_id, assignment_id: set.assignment_id, review_topic: set.review_topic, kind: set.kind, title: set.title,
      status: "draft", target_date: set.target_date, plan_key: planKey, regenerate_note: note || null,
      // a set made from lessons is written again from the same lessons
      ...(set.build ? { build: { size: set.build.size, parts: set.build.parts, est_usd: set.build.est_usd } } : {}),
    }).select("id").single(),
    "new set",
  ) as { id: string };
  if (set.build) {
    const lessons = await lessonIdsOf(set.id);
    if (lessons.length) must(await db().from("question_set_lessons").insert(lessons.map((classwork_id) => ({ set_id: fresh.id, classwork_id }))).select("set_id"), "set lessons");
  }
  revalidatePath("/parent", "layout");
  redirect(`/parent/sets/${fresh.id}?queued=1`);
}

/** Take a question out of any practice run that is in progress. */
async function scrubFromSessions(setId: string, questionId: string) {
  const sessions = must(await db().from("sessions").select("*").eq("set_id", setId).eq("state", "active"), "sessions") as SessionRow[];
  for (const s of sessions) {
    const queue = s.queue.filter((q) => q !== questionId);
    if (s.current_question_id === questionId) {
      const [next, ...rest] = queue;
      // nothing left: start over next time rather than strand him on a missing question
      await db().from("sessions").update(next ? { current_question_id: next, queue: rest } : { state: "abandoned", current_question_id: null, queue: [] }).eq("id", s.id);
    } else if (queue.length !== s.queue.length) {
      await db().from("sessions").update({ queue }).eq("id", s.id);
    }
  }
}

export async function deleteQuestion(form: FormData) {
  await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  const q = must(await db().from("questions").select("*").eq("id", id).single(), "question") as QuestionRow;
  await scrubFromSessions(q.set_id, id);
  must(await db().from("questions").delete().eq("id", id).select("id"), "delete question");
  revalidatePath(`/parent/sets/${q.set_id}`);
}

export async function clearFlag(form: FormData) {
  await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  const q = must(await db().from("questions").update({ flagged: false, flag_note: null }).eq("id", id).select("set_id").single(), "unflag") as { set_id: string };
  revalidatePath(`/parent/sets/${q.set_id}`);
}

/**
 * Parent edits to a question. The code checks (one correct option, figure
 * agrees with the answer, hints don't give it away) must still pass; the
 * parent's own judgment stands in for the model verifier.
 */
export async function saveQuestion(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  const q = must(await db().from("questions").select("*").eq("id", id).single(), "question") as QuestionRow;
  const s = must(await db().from("question_secrets").select("*").eq("question_id", id).single(), "secrets") as QuestionSecretsRow;
  const skill = q.skill_id ? ((await db().from("skills").select("*").eq("id", q.skill_id).maybeSingle()).data as SkillRow | null) : null;

  const prompt = str(form, "prompt");
  const solution = str(form, "solution");
  const hints = [str(form, "hint1"), str(form, "hint2"), str(form, "hint3")];
  if (!prompt || !solution || hints.some((h) => !h)) return fail("The question, the solution and all three hints are needed.");

  let key: AnswerKey = s.answer_key;
  const answer = str(form, "answer");
  if (key.kind === "choice") {
    if (!q.options?.some((o) => o.id === answer)) return fail("Pick one of the options as the answer.");
    key = { ...key, option_id: answer };
  } else if (key.kind === "numeric") {
    const value = Number(answer);
    if (!answer || !Number.isFinite(value)) return fail("The answer must be a number.");
    key = { ...key, value };
  } else if (key.kind === "expression") {
    if (!answer) return fail("Enter the answer.");
    key = { ...key, expr: answer };
  } else if (key.kind === "text") {
    if (!answer) return fail("Enter the answer.");
    key = { ...key, text: answer };
  }
  const options = q.options?.map((o) => ({ ...o, text: form.has(`option_${o.id}`) ? str(form, `option_${o.id}`) : o.text })) ?? null;
  const secrets = { ...s, answer_key: key, accepted_forms: lines(str(form, "accepted_forms")), solution, hints };
  const rebuilt = draftFromAuthored(authoredFromRows({ ...q, prompt, options }, secrets, skill?.name ?? "General"));
  if (!rebuilt.draft) return fail(`Not saved: ${rebuilt.problems.join("; ")}`);
  const problems = staticChecks(rebuilt.draft);
  if (problems.length) return fail(`Not saved: ${problems.join("; ")}`);

  must(await db().from("questions").update({ prompt, options, verification_status: "verified", flagged: false, flag_note: null }).eq("id", id).select("id"), "save question");
  must(
    await db().from("question_secrets").update({ answer_key: key, accepted_forms: secrets.accepted_forms, solution, hints, verifier_notes: "Edited by parent; automatic checks passed." }).eq("question_id", id).select("question_id"),
    "save secrets",
  );
  revalidatePath(`/parent/sets/${q.set_id}`);
  return done("Saved and marked verified.");
}

// ---------- settings ----------

/** What the student may spend in a day on practice he asks for from lessons. */
export async function savePracticeLimit(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const parsed = z.coerce.number().min(0).max(100).safeParse(str(form, "asked_sets_daily_usd"));
  if (!parsed.success) return fail("Enter an amount from 0 to 100 dollars.");
  must(await db().from("settings").update({ asked_sets_daily_usd: Number(parsed.data.toFixed(2)) }).eq("id", 1).select("id"), "save limit");
  revalidatePath("/parent/settings");
  return done(parsed.data === 0 ? "Saved. He cannot ask for new practice; sets for new lessons are still written." : "Saved.");
}

export async function saveSources(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const url = z.union([z.literal(""), z.string().url().startsWith("https://")]);
  const parsed = z.object({ sheet: url, ics: url }).safeParse({ sheet: str(form, "sheet_csv_url"), ics: str(form, "ics_url").replace(/^webcal:/, "https:") });
  if (!parsed.success) return fail("Links must start with https://");
  must(await db().from("settings").update({ sheet_csv_url: parsed.data.sheet || null, ics_url: parsed.data.ics || null }).eq("id", 1).select("id"), "save sources");
  revalidatePath("/parent/settings");
  return done("Saved. They are read on the next run.");
}

export async function saveProfile(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  const profile = must(await db().from("profiles").select("*").eq("id", id).single(), "profile") as Profile;
  const time = z.string().regex(/^\d{2}:\d{2}$/);
  const timezone = str(form, "timezone") || profile.timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    return fail("That time zone isn't recognized. Use a name like America/New_York.");
  }
  const prefs: Profile["reminder_prefs"] = { ...DEFAULT_PREFS[profile.role], ...profile.reminder_prefs, enabled: form.get("enabled") === "on" };
  let grade: number | null | undefined;
  if (profile.role === "student") {
    const t = time.safeParse(str(form, "time"));
    if (!t.success) return fail("Enter a time.");
    prefs.time = t.data;
    prefs.days = [0, 1, 2, 3, 4, 5, 6].filter((d) => form.get(`day_${d}`) === "on");
    const g = str(form, "grade_level");
    if (g) {
      const parsed = z.coerce.number().int().min(1).max(12).safeParse(g);
      if (!parsed.success) return fail("Grade is a number from 1 to 12.");
      grade = parsed.data;
    } else grade = null;
  } else {
    const t = time.safeParse(str(form, "digest_time"));
    if (!t.success) return fail("Enter a time.");
    prefs.digest_time = t.data;
    prefs.digest_day = Math.min(6, Math.max(0, Number(str(form, "digest_day")) || 0));
    prefs.alerts = form.get("alerts") === "on";
  }
  must(await db().from("profiles").update({ display_name: str(form, "display_name") || profile.display_name, timezone, reminder_prefs: prefs, ...(grade !== undefined ? { grade_level: grade } : {}) }).eq("id", id).select("id"), "save profile");
  revalidatePath("/parent/settings");
  return done("Saved.");
}

// ---------- homework marks, class merge, daily email ----------

export async function setHomeworkMark(form: FormData) {
  const profile = await requirePage("parent");
  const id = z.string().uuid().parse(str(form, "id"));
  const mark = z.enum(["parent_done", "not_needed", "parent_clear", "parent_undo"]).parse(str(form, "mark"));
  await markHomework(id, mark, localDate(profile.timezone));
  revalidatePath("/parent", "layout");
  if (form.get("list") === "homework") {
    const query = new URLSearchParams();
    if (str(form, "class")) query.set("class", str(form, "class"));
    if (mark === "parent_done" || mark === "not_needed") query.set("marked", id);
    redirect(`/parent/homework${query.size ? `?${query}` : ""}#${query.has("marked") ? "marked" : id}`);
  }
}

/** The same class turned up under two names: fold this one into another. */
export async function mergeClassInto(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requirePage("parent");
  const parsed = z.object({ from: z.string().uuid(), into: z.string().uuid() }).safeParse({ from: str(form, "from"), into: str(form, "into") });
  if (!parsed.success) return fail("Pick the class to merge into.");
  if (form.get("sure") !== "on") return fail("Tick the box to confirm: merging can't be undone.");
  try {
    await mergeClasses(parsed.data.from, parsed.data.into);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not merge.");
  }
  revalidatePath("/parent", "layout");
  redirect(`/parent/classes/${parsed.data.into}`);
}

export async function sendMeACopy(): Promise<ActionState> {
  const profile = await requirePage("parent");
  if (!emailProvider()) return fail("No mail account is set up yet, so nothing was sent.");
  const r = await sendDailyUpdate({ onlyTo: profile.email });
  revalidatePath("/parent/email");
  return r.results.sent ? done(`Sent to ${profile.email}.`) : fail(`Not sent. ${r.errors[0] ?? "Check the mail account settings."}`);
}

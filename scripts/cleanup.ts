/**
 * One-time tidy-up for when Classroom became the single source of homework.
 *
 *   npm run cleanup               show what would change, change nothing
 *   npm run cleanup -- --apply    do it
 *
 *  1. Sample data from `npm run seed`: its imports, made-up assignments and practice
 *     sets go. A sample set somebody practised on is retired instead, so the
 *     practice history stays.
 *  2. Every classwork item gets its category (assignment, test, lesson, practice, resource).
 *  3. Homework rows are connected to the classwork item they are.
 *  4. Undated rows that are really lesson notes leave the homework list. They stay under Classwork.
 *  5. Classwork that is homework (has a due date, or is Missing) and not on the list is added, quietly.
 *  6. Open work from before the cutoff is marked done, quietly: none of this shows as news in the daily email.
 *
 * Safe to run again: a second run finds nothing left to do.
 */
import { categorize } from "@/lib/classroom/category";
import { linkedItem, planCleanup, withoutSample } from "@/lib/classroom/cleanup";
import { syncHomework } from "@/lib/classroom/sync";
import { localDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassContextRow, ClassRow, ClassworkRow, ImportRow, QuestionSetRow } from "@/lib/types";

const CUTOFF = process.argv.find((a) => /^--before=\d{4}-\d{2}-\d{2}$/.test(a))?.slice(9) ?? "2026-11-01";
const APPLY = process.argv.includes("--apply");

const show = (label: string, lines: string[]) => {
  console.log(`\n${label}: ${lines.length}`);
  for (const l of lines.slice(0, 40)) console.log(`  - ${l}`);
  if (lines.length > 40) console.log(`  … and ${lines.length - 40} more`);
};

async function main() {
  const today = localDate("America/New_York");
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const name = (id: string) => classes.find((c) => c.id === id)?.name ?? "?";
  const imports = must(await db().from("imports").select("id, class_id, source, content_hash, status"), "imports") as Pick<ImportRow, "id" | "class_id" | "source" | "content_hash" | "status">[];
  const assignments = must(await db().from("assignments").select("*"), "assignments") as AssignmentRow[];
  const classwork = must(await db().from("classwork").select("*"), "classwork") as ClassworkRow[];
  const sets = must(await db().from("question_sets").select("id, class_id, title, assignment_id, plan_key, status"), "sets") as Pick<QuestionSetRow, "id" | "class_id" | "title" | "assignment_id" | "plan_key" | "status">[];
  const sessions = must(await db().from("sessions").select("set_id"), "sessions") as { set_id: string }[];
  const plan = planCleanup({ today, cutoff: CUTOFF, imports, assignments, classwork, sets, practised: new Set(sessions.map((s) => s.set_id)) });
  const line = (a: Pick<AssignmentRow, "class_id" | "title" | "due_date">) => `${name(a.class_id)}: ${a.title}${a.due_date ? ` (due ${a.due_date})` : ""}`;
  const setTitle = (id: string) => sets.find((s) => s.id === id)?.title ?? id;

  console.log(`${APPLY ? "APPLYING" : "Dry run (nothing is changed; add --apply to do it)"} · today ${today} · closing open work from before ${CUTOFF}`);
  show("1. Sample assignments to delete", plan.sample.assignments.map(line));
  show("   Sample practice sets to delete (never practised)", plan.sample.deleteSets.map(setTitle));
  show("   Sample practice sets to retire (practised, history kept)", plan.sample.retireSets.filter((id) => sets.find((s) => s.id === id)?.status !== "retired").map(setTitle));
  // imports are a permanent record (the database refuses to delete one): a sample import is set aside instead
  const sampleImports = imports.filter((i) => plan.sample.imports.includes(i.id));
  const setAside = sampleImports.filter((i) => i.status !== "skipped").map((i) => i.id);
  console.log(`   Sample imports to set aside (kept on record, never read again): ${setAside.length}`);

  // class notes that still repeat what only the sample material said
  const notes: { cls: ClassRow; prev: ClassContextRow; next: NonNullable<ReturnType<typeof withoutSample>> }[] = [];
  const sampleSets = new Set([...plan.sample.deleteSets, ...plan.sample.retireSets]);
  const hadSample = new Set([...plan.sample.assignments.map((a) => a.class_id), ...sets.filter((s) => sampleSets.has(s.id)).map((s) => s.class_id), ...sampleImports.flatMap((i) => (i.class_id ? [i.class_id] : []))]);
  for (const cls of classes.filter((c) => hadSample.has(c.id))) {
    const prev = (must(await db().from("class_context").select("*").eq("class_id", cls.id).order("version", { ascending: false }).limit(1), "context") as ClassContextRow[])[0];
    const next = prev ? withoutSample(prev, plan.sample.assignments.map((a) => a.title)) : null;
    if (prev && next) notes.push({ cls, prev, next });
  }
  for (const n of notes) show(`   Class notes for ${n.cls.name}: lines to take out`, n.next.removed.map((r) => r.slice(0, 110)));

  const recat = classwork.flatMap((w) => {
    if (w.category_locked) return [];
    const c = categorize(w);
    return c.category !== w.category || c.optional !== w.optional ? [{ id: w.id, ...c }] : [];
  });
  const cats: Record<string, number> = {};
  for (const w of classwork) cats[w.category_locked ? w.category : categorize(w).category] = (cats[w.category_locked ? w.category : categorize(w).category] ?? 0) + 1;
  console.log(`\n2. Classwork categories to set: ${recat.length} → ${Object.entries(cats).map(([k, n]) => `${n} ${k}`).join(", ")}`);
  console.log(`\n3. Homework rows to connect to their classwork item: ${plan.links.length}`);
  show("4. Undated rows leaving the homework list (they stay under Classwork)", plan.undated.remove.map(line));
  show("   …kept but marked not needed (they have a practice set or a mark)", plan.undated.dismiss.map(line));
  show("   Undated, open, and not on any Classwork page (left alone)", plan.undated.unmatched.map(line));
  show("5. Classwork to add to the homework list", plan.adopt.map((w) => `${name(w.class_id)}: ${w.title}${w.due_date ? ` (due ${w.due_date})` : ""} · ${w.classroom_status ?? "-"}`));
  show(`6. Open work from before ${CUTOFF} to mark done`, [...plan.old.assignments.map(line), ...plan.old.adopted.map(line)]);
  const counts = (t: Record<string, number>) => `To do ${t.todo + t.says_done}, Missing ${t.missing}, Done ${t.done}, Not needed ${t.not_needed}`;
  console.log(`\nHomework now:   ${counts(plan.before)}\nHomework after: ${counts(plan.after)}`);
  if (!APPLY) return;

  // 1. sample data
  if (plan.sample.retireSets.length) must(await db().from("question_sets").update({ status: "retired", assignment_id: null }).in("id", plan.sample.retireSets).select("id"), "retire sets");
  if (plan.sample.deleteSets.length) must(await db().from("question_sets").delete().in("id", plan.sample.deleteSets).select("id"), "delete sets");
  if (plan.sample.assignments.length) must(await db().from("assignments").delete().in("id", plan.sample.assignments.map((a) => a.id)).select("id"), "delete sample assignments");
  if (setAside.length) must(await db().from("imports").update({ status: "skipped", error: "Sample data: set aside by the cleanup." }).in("id", setAside).select("id"), "set sample imports aside");
  for (const n of notes) {
    must(
      await db().from("class_context").insert({ class_id: n.cls.id, version: n.prev.version + 1, doc: n.next.doc, pinned: n.prev.pinned, unsure: n.next.unsure, change_note: "Took out what only the sample data said.", trigger: "cleanup" }).select("id"),
      "class notes",
    );
  }
  // 2. categories
  for (const r of recat) must(await db().from("classwork").update({ category: r.category, optional: r.optional }).eq("id", r.id).select("id"), "category");
  // 3. links
  for (const l of plan.links) must(await db().from("assignments").update({ classwork_id: l.classwork_id }).eq("id", l.assignment_id).select("id"), "link");
  // 4. undated lesson notes
  if (plan.undated.remove.length) must(await db().from("assignments").delete().in("id", plan.undated.remove.map((a) => a.id)).select("id"), "remove undated");
  const now = new Date().toISOString();
  for (const a of plan.undated.dismiss) {
    must(await db().from("assignments").update({ parent_mark: "not_needed", parent_mark_at: now }).eq("id", a.id).select("id"), "dismiss");
    await db().from("homework_changes").insert({ assignment_id: a.id, class_id: a.class_id, day: today, kind: "marked", from_value: null, to_value: "cleanup" });
  }
  // 5. the homework list follows classwork; what this adds is the starting point, not news
  const started = new Date().toISOString();
  for (const classId of new Set(classwork.map((w) => w.class_id))) {
    const r = await syncHomework(classId, today);
    console.log(`   ${name(classId)}: ${r.created} added, ${r.updated} updated, ${r.unchanged} unchanged`);
  }
  must(await db().from("homework_changes").delete().gte("created_at", started).in("kind", ["new", "details", "status", "due"]).select("id"), "quiet sync");
  // 6. old work
  const open = (must(await db().from("assignments").select("*"), "assignments") as AssignmentRow[]).filter((a) => {
    const posted = a.posted_date ?? classwork.find((w) => w.external_id === linkedItem(a.source_url) && w.class_id === a.class_id)?.posted_date ?? null;
    const old = a.due_date ? a.due_date < CUTOFF : Boolean(posted) && posted! < CUTOFF;
    return old && !a.parent_mark && !a.student_done_at && a.status !== "submitted" && a.status !== "graded";
  });
  for (const a of open) {
    must(await db().from("assignments").update({ parent_mark: "done", parent_mark_at: now }).eq("id", a.id).select("id"), "mark done");
    await db().from("homework_changes").insert({ assignment_id: a.id, class_id: a.class_id, day: today, kind: "marked", from_value: null, to_value: "cleanup" });
  }
  console.log(`   Marked done: ${open.length}`);
  console.log("\nDone. Run it again without --apply to confirm nothing is left.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

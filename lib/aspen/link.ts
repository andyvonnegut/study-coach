import { statusFrom } from "@/lib/classroom/sync";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, AssignmentStatus, ClassRow, ClassworkRow } from "@/lib/types";
import { resolveStatus, scoreKind, type Gradebook } from "./score";
import type { AspenBook, AspenItem } from "./snapshot";

/**
 * Homework and the gradebook are joined by a stored link, not by title: the
 * two rarely word an assignment the same way. A link is made by itself only
 * when exactly one gradebook entry and one homework row share class, title and
 * due date; a parent makes the rest on the assignment's page.
 */

type Course = Pick<ClassRow, "id" | "name" | "aliases">;
type Linked = Pick<AssignmentRow, "id" | "class_id" | "title" | "due_date" | "status" | "classroom_status" | "classwork_id" | "gradebook" | "schoolwork">;

export const normalize = (s: string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

/** The one class a gradebook course name belongs to, by name or alias. */
export function classOfCourse<T extends Course>(classes: T[], course: string): T | undefined {
  const hits = classes.filter((c) => [c.name, ...(c.aliases ?? [])].some((n) => normalize(n) === normalize(course)));
  return hits.length === 1 ? hits[0] : undefined;
}

const sameEntry = (a: Pick<AspenItem, "course" | "title" | "due">, b: Pick<Gradebook, "course" | "title" | "due">) =>
  normalize(a.course) === normalize(b.course) && normalize(a.title) === normalize(b.title) && (a.due ?? null) === (b.due ?? null);

/** How a picker names an entry: its course, title and due date exactly as the gradebook writes them. */
export const entryKey = (e: Pick<AspenItem, "course" | "title" | "due">) => JSON.stringify([e.course, e.title, e.due]);

export type GradebookChange = { id: string; class_id: string; gradebook: Gradebook | null; status: AssignmentStatus; from: string; statusChanged: boolean };

/** What Classroom says about a row. A row Classroom knows nothing about stays as it is. */
function classroomStatus(a: Linked, classroom: Map<string, string | null>): AssignmentStatus {
  const text = a.classwork_id && classroom.has(a.classwork_id) ? classroom.get(a.classwork_id) : a.classroom_status;
  const said = statusFrom(text ?? null);
  return said === "unknown" ? a.status : said;
}

const changed = (a: Gradebook | null | undefined, b: Gradebook | null) => JSON.stringify(a ?? null) !== JSON.stringify(b);

/** A row's status and link after the gradebook has had its say. Null: nothing to write. */
function settle(a: Linked, gradebook: Gradebook | null, classroom: Map<string, string | null>): GradebookChange | null {
  const status = resolveStatus(classroomStatus(a, classroom), gradebook?.score);
  if (status === a.status && !changed(a.gradebook, gradebook)) return null;
  return { id: a.id, class_id: a.class_id, gradebook, status, from: a.classroom_status ?? a.status, statusChanged: status !== a.status };
}

/**
 * Bring every linked row up to the gradebook's latest reading, and link the
 * rows that match one entry exactly. Pure: the caller writes the result.
 */
export function planGradebook(input: { book: AspenBook; classes: Course[]; assignments: Linked[]; classroom: Map<string, string | null> }): GradebookChange[] {
  const { book, classes, assignments, classroom } = input;
  const out: GradebookChange[] = [];
  const taken = new Set<AspenItem>();
  for (const a of assignments) {
    if (!a.gradebook) continue;
    const hits = book.items.filter((e) => sameEntry(e, a.gradebook!));
    for (const e of hits) taken.add(e);
    // Keep what is on record when the reading has no single answer: two entries with one name, or none at all.
    // An entry that is gone was most likely not read (a term the portal no longer lists), not a mark taken back.
    const score = hits.length === 1 ? hits[0].score : a.gradebook.score;
    const next: Gradebook = score === a.gradebook.score ? a.gradebook : { ...a.gradebook, score, taken_at: book.taken_at };
    const change = settle(a, next, classroom);
    if (change) out.push(change);
  }
  const open = assignments.filter((a) => !a.gradebook && a.due_date && a.schoolwork?.state !== "merged");
  const keyOf = (classId: string, title: string, due: string | null) => JSON.stringify([classId, normalize(title), due]);
  const rows = new Map<string, Linked[]>();
  for (const a of open) rows.set(keyOf(a.class_id, a.title, a.due_date), [...(rows.get(keyOf(a.class_id, a.title, a.due_date)) ?? []), a]);
  const entries = new Map<string, AspenItem[]>();
  for (const e of book.items) {
    const cls = classOfCourse(classes, e.course);
    if (!cls || !e.due) continue;
    entries.set(keyOf(cls.id, e.title, e.due), [...(entries.get(keyOf(cls.id, e.title, e.due)) ?? []), e]);
  }
  for (const [key, list] of rows) {
    const found = entries.get(key);
    if (list.length !== 1 || found?.length !== 1 || taken.has(found[0])) continue;
    const e = found[0];
    const change = settle(list[0], { course: e.course, title: e.title, due: e.due, score: e.score, taken_at: book.taken_at }, classroom);
    if (change) out.push(change);
  }
  return out;
}

async function load(studentId: string) {
  const [book, classes, assignments] = await Promise.all([
    db().from("aspen_gradebooks").select("taken_at, items").eq("student_id", studentId).maybeSingle(),
    db().from("classes").select("id, name, aliases"),
    db().from("assignments").select("id, class_id, title, due_date, status, classroom_status, classwork_id, gradebook, schoolwork"),
  ]);
  const rows = must(assignments, "assignments") as Linked[];
  const ids = [...new Set(rows.flatMap((a) => (a.classwork_id ? [a.classwork_id] : [])))];
  const classroom = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 200) {
    const work = must(await db().from("classwork").select("id, classroom_status").in("id", ids.slice(i, i + 200)), "classwork") as Pick<ClassworkRow, "id" | "classroom_status">[];
    for (const w of work) classroom.set(w.id, w.classroom_status);
  }
  return { book: must(book, "gradebook") as AspenBook | null, classes: must(classes, "classes") as Course[], assignments: rows, classroom };
}

async function write(changes: GradebookChange[], day: string, opts: { quiet?: boolean } = {}) {
  for (const c of changes) {
    must(await db().from("assignments").update({ gradebook: c.gradebook, status: c.status }).eq("id", c.id).select("id"), "gradebook status");
    if (!c.statusChanged || opts.quiet) continue;
    const closed = c.status === "graded" && scoreKind(c.gradebook?.score) !== "none" && scoreKind(c.gradebook?.score) !== "missing";
    await db().from("homework_changes").insert({ assignment_id: c.id, class_id: c.class_id, day, kind: "status", from_value: c.from, to_value: closed ? "Graded in the gradebook" : c.status });
  }
}

/**
 * After a gradebook reading: refresh the scores on linked homework, link what
 * matches exactly, and let the rule decide each row's status. Safe to repeat.
 * `quiet` records the result without calling it news.
 */
export async function applyGradebook(studentId: string, day: string, opts: { quiet?: boolean } = {}): Promise<{ linked: number; changed: number }> {
  const { book, ...rest } = await load(studentId);
  if (!book) return { linked: 0, changed: 0 };
  const changes = planGradebook({ book, ...rest });
  await write(changes, day, opts);
  return { linked: changes.filter((c) => c.gradebook && !rest.assignments.find((a) => a.id === c.id)?.gradebook).length, changed: changes.filter((c) => c.statusChanged).length };
}

/** The gradebook entries a parent can link to one homework row: its class's, less those other rows hold. */
export async function gradebookChoices(studentId: string, a: Pick<AssignmentRow, "id" | "class_id">): Promise<AspenItem[]> {
  const { book, classes, assignments } = await load(studentId);
  if (!book) return [];
  const held = assignments.filter((o) => o.id !== a.id && o.gradebook).map((o) => o.gradebook!);
  return book.items
    .filter((e) => classOfCourse(classes, e.course)?.id === a.class_id && !held.some((g) => sameEntry(e, g)))
    .sort((x, y) => (y.due ?? "").localeCompare(x.due ?? "") || x.title.localeCompare(y.title));
}

/** A parent links a homework row to a gradebook entry, or takes the link away (`key` null). */
export async function setGradebookLink(studentId: string, assignmentId: string, key: string | null, day: string): Promise<void> {
  const { book, assignments, classroom } = await load(studentId);
  const a = assignments.find((x) => x.id === assignmentId);
  if (!a) throw new Error("No such assignment.");
  const entry = key ? book?.items.find((e) => entryKey(e) === key) : null;
  if (key && !entry) throw new Error("That gradebook entry is no longer there.");
  if (entry && assignments.some((o) => o.id !== a.id && o.gradebook && sameEntry(entry, o.gradebook))) throw new Error("Another assignment already has that gradebook entry.");
  const gradebook = entry ? { course: entry.course, title: entry.title, due: entry.due, score: entry.score, taken_at: book!.taken_at } : null;
  const change = settle(a, gradebook, classroom);
  if (change) await write([change], day);
}

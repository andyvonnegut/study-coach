import { curriculum } from "@/lib/curriculum/view";
import { addDays, prettyDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, ClassworkRow, CurriculumNoteRow, PracticeAssignmentRow, Profile, QuestionSetRow, SessionRow } from "@/lib/types";
import { kickBuild } from "./build";
import { canAssign } from "./lessons";
import { current, entries, setsFor, type LibraryEntry } from "./library";
import { replaces } from "./replacement";
import { requestSet } from "./request";

/**
 * Practice a parent assigns from the Curriculum page. The set is asked for,
 * written, checked and answered like any other set made from lessons; what is
 * added here is who it was assigned to and by when. Whether it is done comes
 * from the student's finished sessions and is never set by hand.
 */

export type PickLesson = { id: string; title: string; day: string; when: string; summary: string };
export type PickChapter = { title: string | null; lessons: PickLesson[] };
export type PickClass = { id: string; name: string; chapters: PickChapter[] };

const short = (day: string, today: string) => `${prettyDate(day).replace(/^\w+, /, "")}${day.slice(0, 4) === today.slice(0, 4) ? "" : `, ${day.slice(0, 4)}`}`;

/**
 * What can be ticked: everything the Curriculum page shows the class studied,
 * in classes that are switched on, under the same chapters. Lessons, readings,
 * worksheets, projects and tests alike; class notices are left out.
 */
export function assignable(
  classes: Pick<ClassRow, "id" | "name" | "active">[],
  rows: ClassworkRow[],
  files: ClassworkFileRow[],
  notes: Map<string, CurriculumNoteRow>,
  today: string,
): PickClass[] {
  return classes.filter((c) => c.active).flatMap((c) => {
    const mine = rows.filter((r) => r.class_id === c.id && canAssign(r, files, notes.get(r.id)));
    if (!mine.length) return [];
    const chapters = curriculum(mine, notes).map((chapter) => ({
      title: chapter.title,
      lessons: chapter.days.flatMap((d) => d.entries.map((e) => ({ id: e.row.id, title: e.section, day: d.day, when: short(d.day, today), summary: e.summary }))),
    }));
    return [{ id: c.id, name: c.name, chapters }];
  });
}

/** The same list read from the database, for a request that cannot trust what the browser sent. */
export async function loadAssignable(classId: string | null, today: string): Promise<PickClass[]> {
  const all = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const classes = all.filter((c) => c.active && (!classId || c.id === classId));
  if (!classes.length) return [];
  const rows = must(await db().from("classwork").select("*").in("class_id", classes.map((c) => c.id)).is("removed_at", null).order("position"), "classwork") as ClassworkRow[];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const files: ClassworkFileRow[] = [];
  const notes: CurriculumNoteRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    files.push(...(must(await db().from("classwork_files").select("*").in("classwork_id", ids.slice(i, i + 200)), "classwork files") as ClassworkFileRow[]));
    notes.push(...(must(await db().from("curriculum_notes").select("*").in("classwork_id", ids.slice(i, i + 200)), "curriculum notes") as CurriculumNoteRow[]));
  }
  return assignable(classes, rows, files, new Map(notes.map((n) => [n.classwork_id, n])), today);
}

/** "Due tomorrow", "Due Tue, Jan 5", "Was due Mon, Jan 4". */
export function dueLabel(due: string, today: string): string {
  const day = due === today ? "today" : due === addDays(today, 1) ? "tomorrow" : prettyDate(due);
  return `${due < today ? "Was due" : "Due"} ${day}`;
}

type Run = Pick<SessionRow, "id" | "set_id" | "state" | "finished_at">;

/** The set and every later version of it, oldest first. */
function versions(setId: string, sets: QuestionSetRow[]): QuestionSetRow[] {
  const out: QuestionSetRow[] = [];
  let next = sets.find((s) => s.id === setId);
  while (next && !out.includes(next)) {
    out.push(next);
    const id = next.id;
    next = sets.find((s) => replaces(s) === id);
  }
  return out;
}

/** The run that settled an assignment: the first one finished on any version of its set after it was assigned. */
function finishedRun(a: PracticeAssignmentRow, chain: QuestionSetRow[], runs: Run[]): Run | null {
  const ids = new Set(chain.map((s) => s.id));
  return runs
    .filter((r) => r.state === "finished" && ids.has(r.set_id) && r.finished_at && Date.parse(r.finished_at) >= Date.parse(a.created_at))
    .sort((x, y) => x.finished_at!.localeCompare(y.finished_at!))[0] ?? null;
}

/**
 * A parent assigns practice on these lessons of one class, due on a day.
 * Lessons that already have a teaching set he has not finished are assigned as
 * that set. If he has finished it, or the set he has was not written to teach,
 * new questions are written and the old set stays.
 */
export async function assignPractice(
  parent: Pick<Profile, "id">,
  student: Pick<Profile, "id" | "timezone">,
  lessonIds: string[],
  dueDate: string,
): Promise<{ set: QuestionSetRow; created: boolean }> {
  const ids = [...new Set(lessonIds)];
  const existing = current(await setsFor(ids));
  let fresh = false;
  if (existing?.status === "ready") {
    const done = must(await db().from("sessions").select("id").eq("student_id", student.id).eq("set_id", existing.id).eq("state", "finished").limit(1), "sessions") as { id: string }[];
    fresh = done.length > 0 || !existing.build?.teach;
  }
  const { set, created } = await requestSet(student, ids, { fresh, parent: parent.id });

  // One open assignment a set: asking again moves its date.
  const before = created ? [] : (must(await db().from("practice_assignments").select("*").eq("set_id", set.id).eq("student_id", student.id), "assignments") as PracticeAssignmentRow[]);
  const runs = before.length ? (must(await db().from("sessions").select("id, set_id, state, finished_at").eq("student_id", student.id).eq("set_id", set.id), "sessions") as Run[]) : [];
  const open = before.find((a) => !finishedRun(a, [set], runs));
  if (open) must(await db().from("practice_assignments").update({ due_date: dueDate, assigned_by: parent.id }).eq("id", open.id).select("id"), "move due date");
  else must(await db().from("practice_assignments").insert({ set_id: set.id, student_id: student.id, assigned_by: parent.id, due_date: dueDate }).select("id"), "assign practice");

  // Writing starts in a server call of its own; the waiting page and the daily run continue it.
  if (created) await kickBuild(set.id);
  return { set, created };
}

export type Assigned = {
  assignment: PracticeAssignmentRow;
  /** The version of the set he should use now. */
  entry: LibraryEntry;
  /** The run that finished it, once there is one. */
  done: Run | null;
  dueLabel: string;
  overdue: boolean;
  /** Written, checked and waiting for him. */
  startable: boolean;
};

/** How many finished assignments are kept in the list. */
const DONE_SHOWN = 10;

/** What a parent has assigned: what is still to do, soonest first, and what was lately finished. */
export async function assignedPractice(studentId: string, today: string): Promise<{ pending: Assigned[]; done: Assigned[] }> {
  const rows = must(await db().from("practice_assignments").select("*").eq("student_id", studentId).order("due_date"), "assignments") as PracticeAssignmentRow[];
  if (!rows.length) return { pending: [], done: [] };
  const sets = must(await db().from("question_sets").select("*"), "sets") as QuestionSetRow[];
  const runs = must(await db().from("sessions").select("id, set_id, state, finished_at").eq("student_id", studentId), "sessions") as Run[];

  const settled = rows.flatMap((assignment) => {
    const chain = versions(assignment.set_id, sets);
    if (!chain.length) return [];
    const done = finishedRun(assignment, chain, runs);
    const newest = [...chain].reverse();
    // A version he is in the middle of, else the newest he can start, else the newest still on its way.
    const shown = done ? chain.find((s) => s.id === done.set_id)!
      : newest.find((s) => runs.some((r) => r.set_id === s.id && r.state === "active"))
        ?? newest.find((s) => s.status === "ready")
        ?? newest.find((s) => s.status !== "retired")
        ?? newest[0];
    return [{ assignment, shown, done }];
  });
  const finished = settled.filter((s) => s.done).sort((a, b) => b.done!.finished_at!.localeCompare(a.done!.finished_at!)).slice(0, DONE_SHOWN);
  const open = settled.filter((s) => !s.done);
  const keep = [...open, ...finished];
  const loaded = await entries([...new Map(keep.map((k) => [k.shown.id, k.shown])).values()], studentId);
  const view = ({ assignment, shown, done }: (typeof keep)[number]): Assigned => {
    const entry = loaded.find((e) => e.set.id === shown.id)!;
    return { assignment, entry, done, dueLabel: dueLabel(assignment.due_date, today), overdue: !done && assignment.due_date < today, startable: !done && entry.state === "ready" };
  };
  return { pending: open.map(view), done: finished.map(view) };
}

export async function unassign(id: string): Promise<void> {
  must(await db().from("practice_assignments").delete().eq("id", id).select("id"), "unassign");
}

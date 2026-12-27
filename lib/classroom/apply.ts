import { createImport, ensureClass, listClasses } from "@/lib/ingest";
import { recordClassDay } from "@/lib/ingest/changes";
import { classForCourse, cleanUrl, upsertClasswork, type ClassworkChange, type ClassworkInput } from "@/lib/ingest/classwork";
import { noteModified } from "@/lib/ingest/classwork-files";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassroomRunRow, ClassworkRow } from "@/lib/types";
import { categorize, CATEGORY_LABEL } from "./category";
import { ANNOUNCEMENTS, courseKey, itemKey, type FailedRun, type Snapshot, type SnapshotCourse, type SnapshotItem } from "./snapshot";
import { syncHomework, type HomeworkSync } from "./sync";

/** A page that suddenly shows a quarter fewer items was probably not read to the end. */
const SHRINK_LIMIT = 0.75;

function inputFrom(item: SnapshotItem): ClassworkInput {
  const files = (list: SnapshotItem["materials"]) => {
    const seen = new Set<string>();
    return list.map((f) => ({ title: f.title.trim() || "Attachment", kind: f.kind?.trim() || null, url: cleanUrl(f.url) })).filter((f) => !seen.has(f.url) && Boolean(seen.add(f.url)));
  };
  const row = {
    external_id: itemKey(item.id),
    kind: item.kind,
    topic: item.kind === "announcement" ? ANNOUNCEMENTS : item.topic?.trim() || null,
    position: item.position,
    title: item.title.trim(),
    description: item.description.trim(),
    posted_date: item.posted_date,
    edited_date: item.edited_date,
    due_date: item.due_date,
    due_time: item.due_date ? item.due_time : null,
    classroom_status: item.status?.trim() || null,
    grade: item.grade?.trim() || null,
    points: item.points?.trim() || null,
    materials: files(item.materials),
    submitted: files(item.submitted),
    source_url: item.url ? cleanUrl(item.url) : null,
    source_updated_at: item.updated_at ?? null,
    turned_in_at: item.turned_in_at && !Number.isNaN(Date.parse(item.turned_in_at)) ? new Date(item.turned_in_at).toISOString() : null,
    answer: item.answer?.trim() || null,
  };
  return { ...row, ...categorize(row), partial: Boolean(item.partial) };
}

export type CourseReport = {
  course: string;
  class_id: string | null;
  className: string | null;
  items: number;
  created: number;
  updated: number;
  unchanged: number;
  removed: number;
  homework: HomeworkSync | null;
  problems: string[];
};
export type ApplyResult = { run_id: string; courses: CourseReport[]; created: number; updated: number; problems: string[]; newImports: number; homeworkChanged: boolean };

const DAY_MS = 86_400_000;

/** What the class notes should hear about: the new and reworded items, announcements included. */
function notesText(cls: ClassRow, rows: ClassworkRow[], changes: ClassworkChange[], day: string, firstLoad: boolean): string {
  const since = new Date(Date.parse(`${day}T12:00:00Z`) - 30 * DAY_MS).toISOString().slice(0, 10);
  const wanted = firstLoad
    ? rows.filter((r) => (r.posted_date ?? r.edited_date ?? "") >= since)
    : rows.filter((r) => changes.some((c) => c.classwork_id === r.id && (c.kind === "new" || c.kind === "edited")));
  const teaching = wanted.filter((r) => r.category !== "resource" && !r.removed_at);
  if (!teaching.length) return "";
  const lines = teaching.map((r) =>
    [
      r.kind === "announcement" ? "[Announcement from the teacher]" : `[${CATEGORY_LABEL[r.category]}] ${r.title}`,
      r.topic && r.kind !== "announcement" ? `unit: ${r.topic}` : "",
      r.posted_date ? `posted: ${r.posted_date}` : "",
      r.due_date ? `due: ${r.due_date}` : "",
      r.materials.length ? `attached: ${r.materials.map((m) => m.title).join("; ")}` : "",
      r.description ? `text: ${r.description.slice(0, 1500)}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  return [`Google Classroom, ${cls.name}: posted or changed`, ...lines].join("\n\n");
}

async function applyCourse(course: SnapshotCourse, classes: ClassRow[], day: string, quiet: boolean): Promise<CourseReport & { changes: ClassworkChange[]; imported: boolean }> {
  const problems: string[] = [];
  const items = course.items.map(inputFrom);
  const hasWork = items.some((i) => i.kind !== "material" && i.kind !== "announcement");
  let cls = classForCourse(classes, { id: courseKey(course.id), name: course.name });
  // A course no class has yet is a new class: switched on only when it carries work.
  cls ??= await ensureClass(course.name || `Course ${courseKey(course.id)}`, { teacher: course.teacher ?? null, externalId: courseKey(course.id), active: hasWork });
  if (!classes.includes(cls)) classes.push(cls);
  const patch: Partial<ClassRow> = {};
  if (!cls.external_id) patch.external_id = courseKey(course.id);
  if (!cls.teacher && course.teacher) patch.teacher = course.teacher;
  if (Object.keys(patch).length) {
    await db().from("classes").update(patch).eq("id", cls.id);
    Object.assign(cls, patch);
  }

  const onRecord = must(await db().from("classwork").select("id, removed_at").eq("class_id", cls.id), "classwork count") as Pick<ClassworkRow, "id" | "removed_at">[];
  const live = onRecord.filter((r) => !r.removed_at).length;
  let complete = course.complete;
  if (complete && live >= 4 && items.length < live * SHRINK_LIMIT) {
    complete = false;
    problems.push(`${course.name}: only ${items.length} of ${live} items were on the page, so nothing was treated as removed.`);
  }
  if (!course.complete) problems.push(`${course.name}: the page was not read to the end.`);
  const unread = items.filter((i) => i.partial).length;
  if (unread) problems.push(`${course.name}: ${unread} item${unread === 1 ? "" : "s"} could not be opened; their details were left as they were.`);

  const result = await upsertClasswork(cls.id, items, day, { complete, quiet });
  const homework = await syncHomework(cls.id, day, day, { quiet });
  const fresh = result.changes.filter((c) => c.kind === "new").length;
  const rows = must(await db().from("classwork").select("*").eq("class_id", cls.id), "classwork") as ClassworkRow[];
  // Which of the student's documents have been worked on since their copy was taken.
  await noteModified(
    course.items.flatMap((i) => {
      const row = i.submitted_modified ? rows.find((r) => r.external_id === itemKey(i.id)) : undefined;
      return row ? [{ classwork_id: row.id, modified: i.submitted_modified! }] : [];
    }),
  );
  const said = [
    fresh ? `${fresh} new in Classwork` : "",
    result.removed ? `${result.removed} taken down` : "",
    homework.created ? `${homework.created} new homework` : "",
    homework.updated ? `${homework.updated} homework updated` : "",
  ].filter(Boolean);
  const text = cls.active ? notesText(cls, rows, result.changes, day, onRecord.length === 0) : "";
  let imported = false;
  if (text) {
    const made = await createImport({ source: "classroom", classId: cls.id, rawText: text, importDate: day, hashOf: `classroom|${cls.id}|${text}` });
    imported = !made.duplicate;
  }
  await recordClassDay({ classId: cls.id, day, created: homework.created, updated: homework.updated, unchanged: homework.unchanged, contextChanged: imported, summary: said.join(", ") });
  return { course: course.name, class_id: cls.id, className: cls.name, items: items.length, created: result.created, updated: result.updated, unchanged: result.unchanged, removed: result.removed, homework, problems, changes: result.changes, imported };
}

/**
 * Take one snapshot in: classwork first, then the homework list and the class
 * day record that derive from it, then the lesson text for the class notes.
 * Safe to repeat: the same snapshot twice changes nothing the second time.
 */
export async function applySnapshot(snap: Snapshot, opts: { day: string }): Promise<ApplyResult> {
  const last = must(await db().from("classroom_runs").select("*").eq("ok", true).order("received_at", { ascending: false }).limit(1), "runs") as ClassroomRunRow[];
  // A different collector words descriptions and attachments its own way: its first load is not news.
  const quiet = last[0]?.collector !== snap.collector;
  const classes = await listClasses();
  const courses: CourseReport[] = [];
  const problems: string[] = [];
  let newImports = 0;
  let homeworkChanged = false;
  for (const course of snap.courses) {
    try {
      const { changes: _changes, imported, ...report } = await applyCourse(course, classes, opts.day, quiet);
      void _changes;
      courses.push(report);
      problems.push(...report.problems);
      if (imported) newImports++;
      homeworkChanged ||= Boolean(report.homework && (report.homework.created || report.homework.updated || report.homework.withdrawn));
    } catch (e) {
      const message = `${course.name}: ${e instanceof Error ? e.message : String(e)}`;
      problems.push(message);
      courses.push({ course: course.name, class_id: null, className: null, items: course.items.length, created: 0, updated: 0, unchanged: 0, removed: 0, homework: null, problems: [message] });
    }
  }
  const created = courses.reduce((n, c) => n + c.created, 0);
  const updated = courses.reduce((n, c) => n + c.updated, 0);
  const run = must(
    await db()
      .from("classroom_runs")
      .insert({ collector: snap.collector, taken_at: snap.taken_at, ok: true, courses: snap.courses.length, items: courses.reduce((n, c) => n + c.items, 0), created, updated, problems })
      .select("*")
      .single(),
    "record run",
  ) as ClassroomRunRow;
  return { run_id: run.id, courses, created, updated, problems, newImports, homeworkChanged };
}

/** The collector ran and could not read Classroom (signed out, page changed). */
export async function recordFailedRun(run: FailedRun): Promise<void> {
  must(await db().from("classroom_runs").insert({ collector: run.collector, taken_at: run.taken_at, ok: false, error: run.error }).select("id"), "record failed run");
}

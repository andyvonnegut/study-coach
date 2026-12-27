import { classOfCourse, normalize } from "@/lib/aspen/link";
import type { AspenBook, AspenItem } from "@/lib/aspen/snapshot";
import { localDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkRow, Profile } from "@/lib/types";

type Course = Pick<ClassRow, "id" | "name" | "aliases">;
type Work = Pick<ClassworkRow, "id" | "class_id" | "title" | "source_url" | "due_date" | "posted_date" | "classroom_status" | "category" | "removed_at" | "grade">;
type Task = Pick<AssignmentRow, "id" | "class_id" | "title" | "source_url" | "due_date" | "posted_date" | "classwork_id" | "status" | "parent_mark" | "gradebook" | "schoolwork">;
type Entry = {
  key: string; classId: string; course: string; title: string; url: string | null;
  due: string | null; posted: string | null; score: string | null; inAspen: boolean;
  /** The gradebook entry a homework row is linked to, as [course, title, due]. */
  link?: string;
};

const date = (e: Entry) => e.due ?? e.posted ?? "";

const linkKey = (course: string, title: string, due: string | null) => JSON.stringify([normalize(course), normalize(title), due]);

// A stored link joins first. Otherwise join only one-to-one matches: repeated titles in a class are common.
export function gradeHistory(today: string, classes: Course[], tasks: Task[], work: Work[], grades: AspenItem[]) {
  const byId = new Map(classes.map((c) => [c.id, c]));
  const byWork = new Map(work.map((w) => [w.id, w]));
  const linked = new Set(tasks.map((t) => t.classwork_id));
  const rows: Entry[] = [];
  function add(t: Task | null, w?: Work) {
    if (w?.removed_at || (!t && w?.category !== "assignment" && w?.category !== "assessment")) return;
    const source = t ?? w!;
    const due = source.due_date;
    const posted = source.posted_date ?? w?.posted_date ?? null;
    const finished = t?.parent_mark || w?.grade ||
      /missing|submitted|turned in|graded|returned/i.test(t?.status ?? w?.classroom_status ?? "");
    if (!finished && !(due ? due < today : posted && posted < today)) return;
    rows.push({
      key: (t ? "task-" : "work-") + source.id, classId: source.class_id,
      course: byId.get(source.class_id)?.name ?? "Other", title: source.title,
      due, posted, url: w?.source_url ?? source.source_url, score: null, inAspen: false,
      link: t?.gradebook ? linkKey(t.gradebook.course, t.gradebook.title, t.gradebook.due) : undefined,
    });
  }
  for (const t of tasks) if(!t.schoolwork || (t.schoolwork.state==="active" && ["assignment","assessment"].includes(t.schoolwork.kind))) add(t, t.classwork_id ? byWork.get(t.classwork_id) : undefined);
  for (const w of work) if (!linked.has(w.id)) add(null, w);

  const incoming: Entry[] = [];
  for (const [i, g] of grades.entries()) {
    const score = g.score && !/^ungraded$/i.test(g.score) ? g.score : null;
    if (!score && (g.due ?? g.assigned ?? "") >= today) continue;
    const cls = classOfCourse(classes, g.course);
    incoming.push({
      key: `aspen-${i}`, classId: cls?.id ?? `aspen-${normalize(g.course)}`, course: cls?.name ?? g.course,
      title: g.title, url: null, due: g.due, posted: g.assigned, score, inAspen: true, link: linkKey(g.course, g.title, g.due),
    });
  }

  function unique(entries: Entry[]) {
    const index = new Map<string, Entry | null>();
    for (const e of entries) {
      if (!e.due) continue;
      const key = JSON.stringify([e.classId, normalize(e.title), e.due]);
      index.set(key, index.has(key) ? null : e);
    }
    return index;
  }
  const matched = new Set<Entry>();
  for (const row of rows) {
    const grade = row.link ? incoming.find((g) => g.link === row.link && !matched.has(g)) : undefined;
    if (!grade) continue;
    row.score = grade.score;
    row.inAspen = true;
    matched.add(grade);
  }
  const local = unique(rows.filter((r) => !r.inAspen));
  for (const [key, grade] of unique(incoming.filter((g) => !matched.has(g)))) {
    const row = local.get(key);
    if (!row || !grade) continue;
    row.score = grade.score;
    row.inAspen = true;
    matched.add(grade);
  }
  return rows.concat(incoming.filter((g) => !matched.has(g)))
    .sort((a, b) => date(b).localeCompare(date(a)) || a.title.localeCompare(b.title));
}

// A year of classwork can exceed the PostgREST row limit.
async function allRows<T>(table: string, columns: string) {
  const rows: T[] = [];
  for (let start = 0; ; start += 500) {
    const batch = must(await db().from(table).select(columns).order("id").range(start, start + 499), table) as unknown as T[];
    rows.push(...batch);
    if (batch.length < 500) return rows;
  }
}

export async function studentGrades(profile: Pick<Profile, "id" | "timezone">, now = new Date()) {
  const [classes, tasks, work, snapshot, latest] = await Promise.all([
    db().from("classes").select("id, name, aliases"),
    allRows<Task>("assignments", "id, class_id, title, source_url, due_date, posted_date, classwork_id, status, parent_mark, gradebook, schoolwork"),
    allRows<Work>("classwork", "id, class_id, title, source_url, due_date, posted_date, classroom_status, category, removed_at, grade"),
    db().from("aspen_gradebooks").select("taken_at, items").eq("student_id", profile.id).maybeSingle(),
    db().from("aspen_runs").select("failure").eq("student_id", profile.id).order("taken_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const book = must(snapshot, "Aspen grades") as AspenBook | null;
  return {
    history: gradeHistory(localDate(profile.timezone, now), must(classes), tasks, work, book?.items ?? []),
    lastSync: book?.taken_at,
    stale: Boolean(book && now.getTime() - Date.parse(book.taken_at) > 20 * 3600_000),
    failure: must(latest)?.failure,
  };
}

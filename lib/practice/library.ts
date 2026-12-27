import { currentVersions, replaces } from "./replacement";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkRow, QuestionSetRow, SessionRow } from "@/lib/types";

/** Where a set stands, in the student's terms. */
export type SetState = "writing" | "checking" | "ready" | "with_parent" | "failed";

export function setState(set: Pick<QuestionSetRow, "status" | "build">): SetState {
  if (set.status === "ready") return "ready";
  if (set.status === "verified") return "with_parent";
  if (set.status === "retired") return "failed";
  return set.build?.written ? "checking" : "writing";
}

export type LessonRef = Pick<ClassworkRow, "id" | "title" | "topic" | "class_id">;
export type LibraryEntry = {
  set: QuestionSetRow;
  state: SetState;
  lessons: LessonRef[];
  /** a run he has started and not finished */
  active: SessionRow | null;
  finished: SessionRow[];
};

/** Sets made from exactly these lessons, newest first. */
export async function setsFor(lessonIds: string[]): Promise<QuestionSetRow[]> {
  const ids = [...new Set(lessonIds)];
  if (!ids.length) return [];
  const touching = must(await db().from("question_set_lessons").select("set_id").in("classwork_id", ids), "set lessons") as { set_id: string }[];
  const candidates = [...new Set(touching.map((t) => t.set_id))];
  if (!candidates.length) return [];
  const links = must(await db().from("question_set_lessons").select("set_id, classwork_id").in("set_id", candidates), "set lessons") as { set_id: string; classwork_id: string }[];
  const exact = candidates.filter((c) => {
    const members = links.filter((l) => l.set_id === c).map((l) => l.classwork_id);
    return members.length === ids.length && members.every((m) => ids.includes(m));
  });
  if (!exact.length) return [];
  const sets = must(await db().from("question_sets").select("*").in("id", exact), "sets") as QuestionSetRow[];
  return sets.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** The set to show for a selection: the newest that is not put aside, else the newest of all. */
export const current = (sets: QuestionSetRow[]): QuestionSetRow | null => sets.find((s) => s.status !== "retired") ?? sets[0] ?? null;

/** Each set with its lessons and this student's runs through it. */
export async function entries(sets: QuestionSetRow[], studentId: string): Promise<LibraryEntry[]> {
  if (!sets.length) return [];
  const ids = sets.map((s) => s.id);
  const links = must(await db().from("question_set_lessons").select("set_id, classwork_id").in("set_id", ids), "set lessons") as { set_id: string; classwork_id: string }[];
  const lessonIds = [...new Set(links.map((l) => l.classwork_id))];
  const lessons = lessonIds.length ? (must(await db().from("classwork").select("id, title, topic, class_id").in("id", lessonIds), "lessons") as LessonRef[]) : [];
  const sessions = must(await db().from("sessions").select("*").eq("student_id", studentId).in("set_id", ids), "sessions") as SessionRow[];
  return sets.map((set) => {
    const mine = sessions.filter((x) => x.set_id === set.id);
    return {
      set,
      state: setState(set),
      lessons: links.filter((l) => l.set_id === set.id).flatMap((l) => lessons.find((x) => x.id === l.classwork_id) ?? []),
      active: mine.find((x) => x.state === "active") ?? null,
      finished: mine.filter((x) => x.state === "finished").sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? "")),
    };
  });
}

/** How long a set that could not be written stays listed, so he can see it failed and ask again. */
const FAILED_DAYS = 3;

/**
 * Everything the student can practise, or is waiting for: ready sets of every
 * kind, and sets made from lessons that are still being written, are with a
 * parent, or lately failed.
 */
export async function library(studentId: string, now: Date = new Date()): Promise<LibraryEntry[]> {
  const all = must(await db().from("question_sets").select("*").order("created_at", { ascending: false }), "sets") as QuestionSetRow[];
  const cutoff = new Date(now.getTime() - FAILED_DAYS * 86_400_000).toISOString();
  const shown = all.filter((s) => s.status === "ready" || (Boolean(s.build) && (s.status !== "retired" || (Boolean(s.requested_by) && s.created_at >= cutoff))));
  const list = await entries(shown, studentId);
  const sessions = list.flatMap((e) => e.active ? [e.active, ...e.finished] : e.finished);
  const visible = new Set(currentVersions(shown, sessions, true).map((s) => s.id));
  return list.filter(({ set }) => visible.has(set.id));
}

export async function entryFor(setId: string, studentId: string): Promise<LibraryEntry | null> {
  const set = (await db().from("question_sets").select("*").eq("id", setId).maybeSingle()).data as QuestionSetRow | null;
  return set ? (await entries([set], studentId))[0] : null;
}

/** For parents: whether each lesson has a practice set of its own, and where it stands. */
export async function lessonSetStates(lessonIds: string[]): Promise<Map<string, { id: string; state: SetState }>> {
  const out = new Map<string, { id: string; state: SetState }>();
  if (!lessonIds.length) return out;
  const links: { set_id: string; classwork_id: string }[] = [];
  for (let i = 0; i < lessonIds.length; i += 200) {
    links.push(...(must(await db().from("question_set_lessons").select("set_id, classwork_id").in("classwork_id", lessonIds.slice(i, i + 200)), "set lessons") as { set_id: string; classwork_id: string }[]));
  }
  if (!links.length) return out;
  const sets = must(await db().from("question_sets").select("*").in("id", [...new Set(links.map((l) => l.set_id))]).in("kind", ["lesson"]).order("created_at", { ascending: false }), "sets") as QuestionSetRow[];
  for (const set of [...sets].sort((a, b) => Number(a.status === "retired") - Number(b.status === "retired"))) {
    for (const l of links.filter((x) => x.set_id === set.id)) if (!out.has(l.classwork_id)) out.set(l.classwork_id, { id: set.id, state: setState(set) });
  }
  return out;
}

/** For the Lessons page: the set made from each single lesson, by lesson id. */
export function byLesson(list: LibraryEntry[]): Map<string, LibraryEntry> {
  const out = new Map<string, LibraryEntry>();
  // Keep a playable version on Lessons while a parent replacement is pending.
  const playable = new Set(list.filter((e) => e.state === "ready").map((e) => e.set.id));
  for (const e of [...list].sort((a, b) => Number(a.state === "failed") - Number(b.state === "failed") || b.set.created_at.localeCompare(a.set.created_at))) {
    if (e.lessons.length !== 1) continue;
    const previous = replaces(e.set);
    if (previous && playable.has(previous) && e.state !== "ready") continue;
    if (!out.has(e.lessons[0].id)) out.set(e.lessons[0].id, e);
  }
  return out;
}

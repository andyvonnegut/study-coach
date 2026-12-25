import { homeworkState, isOpen } from "@/lib/homework";
import { sha256 } from "@/lib/ingest/hash";
import type { AssignmentRow, ClassContextRow, ClassworkRow, ContextDoc, ImportRow, QuestionSetRow } from "@/lib/types";
import { isHomework } from "./category";
import { itemKey } from "./snapshot";

/**
 * The one-time tidy-up when Classroom became the single source: what to remove,
 * what to close and what to connect. This file only decides; scripts/cleanup.ts
 * prints the decision and, when told to, carries it out.
 */

export const SEED_PLAN_KEY = "seed:inequalities-warm-up";
const SEED_HASHES = new Set(["seed:paste:v1", ...Array.from({ length: 12 }, (_, i) => `seed:item:${i}:v1`)].map((s) => sha256(s)));
/** Phrases that only the sample material used. */
const SAMPLE_TEXT = /\bunit 5\b|\bpacket\b|\brivera\b|graphing worksheet/i;

/** The Classroom item a homework link points at, as the number classwork is kept under. */
export function linkedItem(url: string | null | undefined): string | null {
  const id = (url ?? "").match(/classroom\.google\.com\/(?:u\/\d+\/)?c\/[^/]+\/[a-z]+\/([^/?#]+)/)?.[1];
  return id ? itemKey(id) : null;
}

export type CleanupInput = {
  today: string;
  /** Open work from before this day is closed. */
  cutoff: string;
  imports: Pick<ImportRow, "id" | "source" | "content_hash">[];
  assignments: AssignmentRow[];
  classwork: ClassworkRow[];
  sets: Pick<QuestionSetRow, "id" | "title" | "assignment_id" | "plan_key" | "status">[];
  /** Ids of sets somebody has practised on. */
  practised: Set<string>;
};

export type CleanupPlan = {
  sample: { imports: string[]; assignments: AssignmentRow[]; deleteSets: string[]; retireSets: string[] };
  /** Homework rows and the classwork item each one is. */
  links: { assignment_id: string; classwork_id: string }[];
  /** Undated rows that are a classwork item and not homework: out of the list (they stay in Classwork). */
  undated: { remove: AssignmentRow[]; dismiss: AssignmentRow[]; unmatched: AssignmentRow[] };
  /** Classwork that is homework and not on the list yet. */
  adopt: ClassworkRow[];
  /** Open work from before the cutoff, to be marked done. */
  old: { assignments: AssignmentRow[]; adopted: ClassworkRow[] };
  before: Record<string, number>;
  after: Record<string, number>;
};

const tally = (rows: Pick<AssignmentRow, "status" | "due_date" | "student_done_at" | "parent_mark">[], today: string) => {
  const out: Record<string, number> = { todo: 0, says_done: 0, missing: 0, done: 0, not_needed: 0 };
  for (const r of rows) out[homeworkState(r, today)]++;
  return out;
};

export function planCleanup(input: CleanupInput): CleanupPlan {
  const { today, cutoff } = input;
  const seedImports = input.imports.filter((i) => i.source === "seed" || SEED_HASHES.has(i.content_hash)).map((i) => i.id);
  const fake = input.assignments.filter((a) => a.source_import_ids.length > 0 && a.source_import_ids.every((id) => seedImports.includes(id)));
  const fakeIds = new Set(fake.map((a) => a.id));
  const sampleSets = input.sets.filter((s) => s.plan_key === SEED_PLAN_KEY || (s.assignment_id !== null && fakeIds.has(s.assignment_id)));
  const real = input.assignments.filter((a) => !fakeIds.has(a.id));

  const byItem = new Map(input.classwork.map((w) => [`${w.class_id}|${w.external_id}`, w]));
  const workOf = (a: AssignmentRow) => (a.classwork_id ? input.classwork.find((w) => w.id === a.classwork_id) : undefined) ?? byItem.get(`${a.class_id}|${linkedItem(a.source_url)}`);
  const links = real.flatMap((a) => {
    const w = workOf(a);
    return w && a.classwork_id !== w.id ? [{ assignment_id: a.id, classwork_id: w.id }] : [];
  });

  const hasSet = (a: AssignmentRow) => input.sets.some((s) => s.assignment_id === a.id);
  const undatedOpen = real.filter((a) => !a.due_date && isOpen(a, today));
  const notHomework = undatedOpen.filter((a) => {
    const w = workOf(a);
    return w !== undefined && !isHomework(w);
  });
  const remove = notHomework.filter((a) => !hasSet(a) && !a.student_done_at && !a.parent_mark);
  const dismiss = notHomework.filter((a) => !remove.includes(a));
  const unmatched = undatedOpen.filter((a) => !workOf(a));
  const gone = new Set(remove.map((a) => a.id));

  const kept = real.filter((a) => !gone.has(a.id));
  const onList = new Set(kept.map((a) => workOf(a)?.id).filter(Boolean));
  const adopt = input.classwork.filter((w) => isHomework(w) && !onList.has(w.id));

  const isOld = (due: string | null, posted: string | null | undefined) => (due ? due < cutoff : Boolean(posted) && posted! < cutoff);
  const dismissed = new Set(dismiss.map((a) => a.id));
  const oldAssignments = kept.filter((a) => !dismissed.has(a.id) && isOpen(a, today) && isOld(a.due_date, a.posted_date ?? workOf(a)?.posted_date));
  const asHomework = (w: ClassworkRow) => ({ status: /missing/i.test(w.classroom_status ?? "") ? ("missing" as const) : /graded|returned/i.test(w.classroom_status ?? "") ? ("graded" as const) : /turned in/i.test(w.classroom_status ?? "") ? ("submitted" as const) : ("assigned" as const), due_date: w.due_date, student_done_at: null, parent_mark: null });
  const oldAdopted = adopt.filter((w) => isOpen(asHomework(w), today) && isOld(w.due_date, w.posted_date));

  const closed = new Set(oldAssignments.map((a) => a.id));
  const after = tally(
    [
      ...kept.map((a) => (closed.has(a.id) ? { ...a, parent_mark: "done" as const } : dismissed.has(a.id) ? { ...a, parent_mark: "not_needed" as const } : a)),
      ...adopt.map((w) => (oldAdopted.includes(w) ? { ...asHomework(w), parent_mark: "done" as const } : asHomework(w))),
    ],
    today,
  );
  return {
    sample: { imports: seedImports, assignments: fake, deleteSets: sampleSets.filter((s) => !input.practised.has(s.id)).map((s) => s.id), retireSets: sampleSets.filter((s) => input.practised.has(s.id)).map((s) => s.id) },
    links,
    undated: { remove, dismiss, unmatched },
    adopt,
    old: { assignments: oldAssignments, adopted: oldAdopted },
    before: tally(input.assignments, today),
    after,
  };
}

/** Class notes with what only the sample material said taken out. Null when there is nothing to take out. */
export function withoutSample(prev: Pick<ClassContextRow, "doc" | "unsure">, fakeTitles: string[]): { doc: ContextDoc; unsure: string[]; removed: string[] } | null {
  const removed: string[] = [];
  const titles = fakeTitles.map((t) => t.toLowerCase());
  const keep = (text: string) => {
    const drop = SAMPLE_TEXT.test(text) || titles.some((t) => text.toLowerCase().includes(t));
    if (drop) removed.push(text);
    return !drop;
  };
  const doc: ContextDoc = {
    ...prev.doc,
    notes: prev.doc.notes.filter(keep),
    teacher_question_styles: prev.doc.teacher_question_styles.filter(keep),
    upcoming_assessments: prev.doc.upcoming_assessments.filter((a) => keep(a.title)),
    current_unit: prev.doc.current_unit && SAMPLE_TEXT.test(prev.doc.current_unit) ? null : prev.doc.current_unit,
  };
  const unsure = prev.unsure.filter(keep);
  return removed.length ? { doc, unsure, removed } : null;
}

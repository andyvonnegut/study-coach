import { createHash } from "node:crypto";
import { isReadable } from "@/lib/classroom/review";
import { dayOf } from "@/lib/classroom/view";
import { fileKeyOf } from "@/lib/ingest/classwork";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkFileRow, ClassworkRow } from "@/lib/types";

/**
 * Practice made from lessons. One to three lessons are shown to the writer as
 * the teacher's own files; a longer review is written from a short outline of
 * each lesson, in parts, so a whole term fits.
 */

export { EST_PER_PART_USD, FILES_DIRECT, MAX_LESSONS, sizeFor } from "./size";

export const FILES_PER_LESSON = 8;
/** A lesson with no file needs at least this much written by the teacher to practise from. */
const MIN_DESCRIPTION = 80;

type Lesson = Pick<ClassworkRow, "id" | "kind" | "category" | "removed_at" | "title" | "description" | "materials">;

/** The teacher's files on a lesson that the model can read, in the order they are attached. */
export function lessonFiles(row: Pick<ClassworkRow, "id" | "materials">, files: ClassworkFileRow[]): ClassworkFileRow[] {
  const mine = files.filter((f) => f.classwork_id === row.id && isReadable(f));
  const out: ClassworkFileRow[] = [];
  for (const m of row.materials) {
    const copy = mine.find((f) => fileKeyOf(f.url) === fileKeyOf(m.url));
    if (copy && !out.includes(copy)) out.push(copy);
  }
  return out.slice(0, FILES_PER_LESSON);
}

const said = (row: Pick<ClassworkRow, "title" | "description">) => {
  const text = row.description.replace(/\s+/g, " ").trim();
  return text === row.title ? "" : text;
};

/** Practice can be written from a lesson or a practice item that has a readable file, or enough written by the teacher. */
export function canPractise(row: Lesson, files: ClassworkFileRow[]): boolean {
  if (row.removed_at || row.kind === "announcement") return false;
  if (row.category !== "lesson" && row.category !== "practice") return false;
  return lessonFiles(row, files).length > 0 || said(row).length >= MIN_DESCRIPTION;
}

export const lessonWords = said;

/** Contiguous shares, so each part of a long review covers lessons that were taught together. */
export function splitParts<T>(items: T[], parts: number): T[][] {
  const out: T[][] = [];
  const n = Math.max(1, Math.min(parts, items.length || 1));
  for (let i = 0; i < n; i++) out.push(items.slice(Math.floor((i * items.length) / n), Math.floor(((i + 1) * items.length) / n)));
  while (out.length < parts) out.push([]);
  return out;
}

/** The same lessons always give the same key, so asking twice gives the same set. */
export function selectionKey(ids: string[]): string {
  const sorted = [...new Set(ids)].sort();
  if (sorted.length === 1) return `lesson:${sorted[0]}`;
  return `mix:${createHash("sha256").update(sorted.join(",")).digest("hex").slice(0, 20)}`;
}

export function setTitle(lessons: Pick<ClassworkRow, "title" | "topic">[]): string {
  if (lessons.length === 1) return `Practice: ${lessons[0].title}`;
  const units = [...new Set(lessons.map((l) => l.topic).filter((t): t is string => Boolean(t)))];
  const count = `${lessons.length} lessons`;
  if (!units.length) return `Review: ${count}`;
  return `Review: ${units.slice(0, 3).join(", ")}${units.length > 3 ? ` and ${units.length - 3} more` : ""} (${count})`;
}

export type LoadedLessons = { rows: ClassworkRow[]; files: ClassworkFileRow[] };

/** Lessons in the order they were taught, with their stored copies. */
export async function loadLessons(ids: string[]): Promise<LoadedLessons> {
  if (!ids.length) return { rows: [], files: [] };
  const rows = must(await db().from("classwork").select("*").in("id", ids), "lessons") as ClassworkRow[];
  rows.sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || b.position - a.position || a.title.localeCompare(b.title));
  const files = must(await db().from("classwork_files").select("*").in("classwork_id", ids), "lesson files") as ClassworkFileRow[];
  return { rows, files };
}

export async function lessonIdsOf(setId: string): Promise<string[]> {
  const links = must(await db().from("question_set_lessons").select("classwork_id").eq("set_id", setId), "set lessons") as { classwork_id: string }[];
  return links.map((l) => l.classwork_id);
}

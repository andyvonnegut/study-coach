import { isStale } from "@/lib/ingest/classwork-files";
import type { ClassworkFile, ClassworkFileRow, ClassworkRow } from "@/lib/types";
import { attachmentHref } from "./view";

/** Classroom shows the work as handed in (or already marked). */
export const handedIn = (status: string | null | undefined) => /turned in|graded|returned/i.test(status ?? "");

const isForm = (f: ClassworkFile) => /form/i.test(f.kind ?? "") || /docs\.google\.com\/forms|forms\.gle/i.test(f.url);

export type SubmittedFile = {
  file: ClassworkFile;
  /** The stored copy when there is one, the original link otherwise. */
  href: string;
  stored: boolean;
  /** When the copy was taken. */
  copiedAt: string | null;
  /** The document has changed since the copy: a newer one arrives at the next reading. */
  stale: boolean;
};

export type Submission = {
  handedIn: boolean;
  status: string | null;
  turnedInAt: string | null;
  grade: string | null;
  files: SubmittedFile[];
  answer: string | null;
  /** Handed in with nothing to open: answered in a form the teacher attached, or nothing was attached at all. */
  nothing: { form: ClassworkFile | null } | null;
};

type Item = Pick<ClassworkRow, "classroom_status" | "grade" | "materials" | "submitted" | "turned_in_at" | "answer">;
type Copy = Pick<ClassworkFileRow, "id" | "url" | "fetched_at" | "source_modified_at" | "latest_modified_at">;

/**
 * What the student handed in for one Classroom item, as a parent sees it: the
 * status and time from Classroom, and each file as the copy the collector keeps
 * up to date. Null for an item with nothing handed in and nothing attached.
 */
export function submissionOf(row: Item, copies: Copy[], fileBase: string): Submission | null {
  const done = handedIn(row.classroom_status);
  const answer = row.answer?.trim() || null;
  if (!done && !row.submitted.length && !answer) return null;
  const files = row.submitted.map((file) => {
    const copy = copies.find((c) => c.url === file.url);
    return { file, ...attachmentHref(file, copies, fileBase), copiedAt: copy ? copy.source_modified_at ?? copy.fetched_at : null, stale: copy ? isStale(copy) : false };
  });
  return {
    handedIn: done,
    status: row.classroom_status,
    turnedInAt: done ? row.turned_in_at ?? null : null,
    grade: row.grade,
    files: files.map(({ file, href, stored, copiedAt, stale }) => ({ file, href, stored, copiedAt, stale })),
    answer,
    nothing: done && !files.length && !answer ? { form: row.materials.find(isForm) ?? null } : null,
  };
}

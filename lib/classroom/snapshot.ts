import { z } from "zod";

/**
 * What a collector sends: everything on the Classwork tab of every course, read
 * at one moment. The Apps Script collector and the browser collector both
 * produce this shape, so nothing after this point knows which one ran.
 */

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const FileSchema = z.object({ title: z.string().max(500), kind: z.string().max(60).nullable(), url: z.string().max(2000) });

export const SnapshotItem = z.object({
  /** Classroom's id for the item. */
  id: z.string().min(1).max(200),
  /** "announcement" is a teacher's post on the Stream tab. */
  kind: z.enum(["assignment", "quiz", "question", "material", "announcement"]),
  topic: z.string().max(300).nullable(),
  position: z.number().int().nonnegative(),
  title: z.string().min(1).max(500),
  description: z.string().max(20_000),
  posted_date: DATE,
  edited_date: DATE,
  due_date: DATE,
  due_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullish(),
  /** Classroom's wording: "Assigned", "Turned in", "Turned in late", "Missing", "Graded", "Returned". */
  status: z.string().max(60).nullable(),
  grade: z.string().max(60).nullable(),
  points: z.string().max(60).nullable().optional(),
  url: z.string().max(2000).nullable(),
  materials: z.array(FileSchema).max(200),
  submitted: z.array(FileSchema).max(200),
  /** Classroom's own "last changed" time, when the collector can see it. */
  updated_at: z.string().max(40).nullable().optional(),
  /** When each of the student's own Drive files was last changed, by Drive file id. */
  submitted_modified: z.record(z.string().max(200), z.string().max(40)).optional(),
  /** When the work was last handed in. Left out by a collector that cannot see it. */
  turned_in_at: z.string().max(40).nullish(),
  /** The student's answer to a question asked on the Classwork page. */
  answer: z.string().max(5000).nullish(),
  /** Only the row could be read, not its details: keep whatever details are on record. */
  partial: z.boolean().optional(),
});
export type SnapshotItem = z.infer<typeof SnapshotItem>;

export const SnapshotCourse = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(300),
  teacher: z.string().max(200).nullable().optional(),
  /** False when the collector knows it did not see the whole page. */
  complete: z.boolean(),
  items: z.array(SnapshotItem).max(5000),
});
export type SnapshotCourse = z.infer<typeof SnapshotCourse>;

export const Snapshot = z.object({
  collector: z.enum(["apps_script", "browser"]),
  taken_at: z.string().max(40),
  courses: z.array(SnapshotCourse).min(1).max(200),
});
export type Snapshot = z.infer<typeof Snapshot>;

/** A collector that could not read Classroom says so, so the family hears about it. */
export const FailedRun = z.object({ collector: z.enum(["apps_script", "browser"]), taken_at: z.string().max(40), ok: z.literal(false), error: z.string().max(500) });
export type FailedRun = z.infer<typeof FailedRun>;

/** Where announcements sit on the Classwork page, since Classroom gives them no topic. */
export const ANNOUNCEMENTS = "Announcements";

/** An announcement has no title: its opening words stand in. Both collectors use this rule. */
export function postTitle(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= 90) return t;
  const cut = t.slice(0, 90);
  const space = cut.lastIndexOf(" ");
  return `${space > 40 ? cut.slice(0, space) : cut}…`;
}

const DIGITS = /^\d+$/;
const decode = (s: string) => {
  try {
    return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return "";
  }
};

/**
 * Classroom writes an id two ways: the number (the API) and that number in
 * base64 (links). Items are kept by number, courses the way links show them.
 */
export function itemKey(id: string): string {
  const t = id.trim();
  if (DIGITS.test(t)) return t;
  const n = decode(t);
  return DIGITS.test(n) ? n : t;
}
export function courseKey(id: string): string {
  const t = id.trim();
  return (DIGITS.test(t) ? Buffer.from(t, "utf8").toString("base64") : t).replace(/=+$/, "");
}

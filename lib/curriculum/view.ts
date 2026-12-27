import { ANNOUNCEMENTS } from "@/lib/classroom/snapshot";
import { dayOf } from "@/lib/classroom/view";
import { prettyDate } from "@/lib/dates";
import type { ClassworkRow, CurriculumActivity, CurriculumNoteRow } from "@/lib/types";

/**
 * How the Curriculum page lays a class out: chapters, newest first; under each
 * the days something was posted, newest first; under each day the posts.
 * Nothing here reads the database.
 */

type Post = Pick<ClassworkRow, "id" | "kind" | "topic" | "title" | "description" | "position" | "posted_date" | "edited_date" | "first_seen">;

export type Entry<T> = {
  row: T;
  note: CurriculumNoteRow | null;
  /** The lesson or part: from the note, else the post's own title. */
  section: string;
  /** What the class did: from the note, else what the teacher wrote. */
  summary: string;
};
export type Day<T> = { day: string; entries: Entry<T>[] };
export type Chapter<T> = {
  /** Null: class business and posts that belong to no unit. */
  title: string | null;
  first: string;
  last: string;
  posts: number;
  days: Day<T>[];
};

const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

/** Where a post sits until it has a note: under its Classroom unit, when it has one. */
const fallbackChapter = (row: Post): string | null => (row.kind !== "announcement" && row.topic && row.topic !== ANNOUNCEMENTS ? row.topic : null);

export function curriculum<T extends Post>(rows: T[], notes: Map<string, CurriculumNoteRow>): Chapter<T>[] {
  const chapters = new Map<string, { title: string | null; byDay: Map<string, Entry<T>[]> }>();
  for (const row of rows) {
    const note = notes.get(row.id) ?? null;
    const title = note ? note.chapter : fallbackChapter(row);
    const key = title ? squeeze(title).toLowerCase() : "";
    const chapter = chapters.get(key) ?? { title, byDay: new Map<string, Entry<T>[]>() };
    const said = squeeze(row.description);
    const entry: Entry<T> = { row, note, section: note?.section || row.title, summary: note?.summary ?? (said === squeeze(row.title) ? "" : said) };
    chapter.byDay.set(dayOf(row), [...(chapter.byDay.get(dayOf(row)) ?? []), entry]);
    chapters.set(key, chapter);
  }
  const out: Chapter<T>[] = [...chapters.values()].map(({ title, byDay }) => {
    const days = [...byDay.entries()].map(([day, entries]) => ({ day, entries: entries.sort((a, b) => a.row.position - b.row.position) })).sort((a, b) => b.day.localeCompare(a.day));
    return { title, first: days[days.length - 1].day, last: days[0].day, posts: days.reduce((n, d) => n + d.entries.length, 0), days };
  });
  // what the class is on now comes first; class business goes after every chapter
  return out.sort((a, b) => Number(a.title === null) - Number(b.title === null) || b.last.localeCompare(a.last) || (a.title ?? "").localeCompare(b.title ?? ""));
}

/** The most recent `days` class days of what was taught, still under their chapters: the short version for a page that shows every class. */
export function latest<T>(chapters: Chapter<T>[], days: number): Chapter<T>[] {
  const taught = chapters.filter((c) => c.title !== null);
  const from = taught.length ? taught : chapters;
  const keep = new Set([...new Set(from.flatMap((c) => c.days.map((d) => d.day)))].sort((a, b) => b.localeCompare(a)).slice(0, days));
  return from.map((c) => ({ ...c, days: c.days.filter((d) => keep.has(d.day)) })).filter((c) => c.days.length > 0);
}

/** "Thu, Dec 17", with the year when it is not this one. */
export function dayLabel(day: string, today: string): string {
  return day.slice(0, 4) === today.slice(0, 4) ? prettyDate(day) : `${prettyDate(day)}, ${day.slice(0, 4)}`;
}

/** "Dec 15 – Dec 18", or one day when the chapter has only one. */
export function spanLabel(chapter: Pick<Chapter<unknown>, "first" | "last">, today: string): string {
  const short = (d: string) => dayLabel(d, today).replace(/^\w+, /, "");
  return chapter.first === chapter.last ? short(chapter.last) : `${short(chapter.first)} – ${short(chapter.last)}`;
}

export const ACTIVITY_LABEL: Record<CurriculumActivity, string> = {
  notes: "Notes",
  classwork: "Classwork",
  practice: "Practice",
  review: "Review",
  assignment: "Assignment",
  assessment: "Test or quiz",
  project: "Project",
  reading: "Reading",
  notice: "Notice",
};

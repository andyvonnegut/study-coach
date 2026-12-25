import { addDays, prettyDate } from "@/lib/dates";
import type { ClassworkCategory, ClassworkChangeKind, ClassworkChangeRow, ClassworkFile, ClassworkFileRow, ClassworkRow } from "@/lib/types";

/**
 * How the Classwork pages lay a course's record out. Nothing here reads the
 * database: the pages fetch rows and these functions sort them into what is shown.
 *
 *  - Assignments: work to hand in and tests, by unit.
 *  - Lessons:     notes, slides, readings, practice games and class resources, by unit.
 *  - Class days:  everything, by the day it was posted.
 */

export const TABS = ["assignments", "lessons", "days"] as const;
export type Tab = (typeof TABS)[number];
export const TAB_LABEL: Record<Tab, string> = { assignments: "Assignments", lessons: "Lessons", days: "Class days" };
export const tabOf = (value: string | undefined): Tab => (TABS as readonly string[]).includes(value ?? "") ? (value as Tab) : "assignments";

const ASSIGNED: ClassworkCategory[] = ["assignment", "assessment"];
export const isAssigned = (row: Pick<ClassworkRow, "category">) => ASSIGNED.includes(row.category);
export const isLesson = (row: Pick<ClassworkRow, "category">) => !isAssigned(row);

type Dated = Pick<ClassworkRow, "posted_date" | "edited_date" | "first_seen">;
/** The day an item belongs to: when it was posted, else when it was last edited, else when it was first read. */
export const dayOf = (row: Dated): string => row.posted_date ?? row.edited_date ?? row.first_seen.slice(0, 10);

/** The day that matters most for an item on the Assignments tab: when it is due, else when it was posted. */
const dueOrDay = (row: Dated & Pick<ClassworkRow, "due_date">) => row.due_date ?? dayOf(row);

export type TopicGroup<T> = { topic: string | null; latest: string; items: T[] };

/** Items under their unit, newest unit first, newest item first within it. */
function byTopic<T extends Dated & Pick<ClassworkRow, "topic" | "due_date" | "position">>(rows: T[], when: (row: T) => string): TopicGroup<T>[] {
  const groups = new Map<string, TopicGroup<T>>();
  for (const row of rows) {
    const key = row.topic ?? "";
    const g = groups.get(key) ?? { topic: row.topic, latest: "", items: [] };
    g.items.push(row);
    if (when(row) > g.latest) g.latest = when(row);
    groups.set(key, g);
  }
  for (const g of groups.values()) g.items.sort((a, b) => when(b).localeCompare(when(a)) || a.position - b.position);
  return [...groups.values()].sort((a, b) => b.latest.localeCompare(a.latest) || (a.topic ?? "").localeCompare(b.topic ?? ""));
}

type Listed = Dated & Pick<ClassworkRow, "topic" | "due_date" | "position" | "category">;

/** Work to hand in and tests, by unit. */
export function assignmentsTab<T extends Listed>(rows: T[]): TopicGroup<T>[] {
  return byTopic(rows.filter(isAssigned), dueOrDay);
}

/** Notes, slides, readings, practice and resources, by unit. */
export function lessonsTab<T extends Listed>(rows: T[]): TopicGroup<T>[] {
  return byTopic(rows.filter(isLesson), dayOf);
}

export type DayGroup<T> = { day: string; items: T[] };

/** Everything by the day it was posted, newest day first; `recent` is the last `window` days. */
export function classDays<T extends Dated & Pick<ClassworkRow, "position">>(rows: T[], today: string, window = 30): { recent: DayGroup<T>[]; earlier: DayGroup<T>[] } {
  const days = new Map<string, T[]>();
  for (const row of rows) days.set(dayOf(row), [...(days.get(dayOf(row)) ?? []), row]);
  const all = [...days.entries()].map(([day, items]) => ({ day, items: items.sort((a, b) => a.position - b.position) })).sort((a, b) => b.day.localeCompare(a.day));
  const from = addDays(today, -window);
  return { recent: all.filter((d) => d.day >= from), earlier: all.filter((d) => d.day < from) };
}

/**
 * What is new to this parent: items with a logged change after they last pressed
 * "Mark all seen", and items first read on a later day than that. Someone who
 * has never pressed it sees the last two weeks of changes as new, not the whole record.
 */
export function newSince(
  rows: Pick<ClassworkRow, "id" | "first_seen">[],
  changes: Pick<ClassworkChangeRow, "classwork_id" | "kind" | "created_at">[],
  seenAt: string | null | undefined,
  today: string,
): Map<string, ClassworkChangeKind[]> {
  const since = seenAt ?? `${addDays(today, -14)}T00:00:00.000Z`;
  const out = new Map<string, ClassworkChangeKind[]>();
  for (const c of changes) {
    if (Date.parse(c.created_at) <= Date.parse(since)) continue;
    const kinds = out.get(c.classwork_id) ?? [];
    if (!kinds.includes(c.kind)) kinds.push(c.kind);
    out.set(c.classwork_id, kinds);
  }
  if (seenAt) {
    const seenDay = seenAt.slice(0, 10);
    for (const r of rows) if (r.first_seen.slice(0, 10) > seenDay && !out.has(r.id)) out.set(r.id, ["new"]);
  }
  return out;
}

const KIND_WORD: Record<ClassworkChangeKind, string> = { new: "New", status: "Status changed", grade: "Graded", due: "Due date changed", edited: "Edited", attachments: "Attachments changed", removed: "Removed" };
/** The badge text for an item that is new to the parent. */
export function newLabel(kinds: ClassworkChangeKind[]): string {
  if (kinds.includes("new")) return "New";
  if (kinds.includes("removed")) return "Removed";
  return KIND_WORD[kinds[0]] ?? "Changed";
}

const shortDay = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? prettyDate(d) : d);

/** One logged change in plain words, for the Overview card. */
export function changeText(change: Pick<ClassworkChangeRow, "kind" | "from_value" | "to_value">): string {
  const to = change.to_value;
  switch (change.kind) {
    case "new":
      return "new";
    case "due":
      return to ? (change.from_value ? `due date moved to ${shortDay(to)}` : `now due ${shortDay(to)}`) : "due date taken off";
    case "status":
      return to ? `now ${to}` : "status cleared";
    case "grade":
      return to ? `graded: ${to}` : "grade taken off";
    case "removed":
      return "taken down by the teacher";
    case "edited":
      return "edited by the teacher";
    case "attachments":
      return "attachments changed";
  }
}

/** The kinds worth a line on the Overview: an edit to the wording is not news. */
export const NEWSWORTHY: ClassworkChangeKind[] = ["new", "due", "status", "grade", "removed"];

export type NewsLine = { classwork_id: string; class_id: string; title: string; text: string; at: string };

/** The latest change of each kind per item, newest first, with the item's title. */
export function news(changes: ClassworkChangeRow[], rows: Pick<ClassworkRow, "id" | "title">[]): NewsLine[] {
  const title = new Map(rows.map((r) => [r.id, r.title]));
  const latest = new Map<string, ClassworkChangeRow>();
  for (const c of changes) {
    if (!NEWSWORTHY.includes(c.kind) || !title.has(c.classwork_id)) continue;
    const key = `${c.classwork_id}|${c.kind}`;
    const had = latest.get(key);
    if (!had || c.created_at > had.created_at) latest.set(key, c);
  }
  // an item that is new this week does not also need "now Assigned" beside it
  const fresh = new Set([...latest.values()].filter((c) => c.kind === "new").map((c) => c.classwork_id));
  return [...latest.values()]
    .filter((c) => c.kind === "new" || c.kind === "removed" || !fresh.has(c.classwork_id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((c) => ({ classwork_id: c.classwork_id, class_id: c.class_id, title: title.get(c.classwork_id)!, text: changeText(c), at: c.created_at }));
}

/** Where an attachment opens: the stored copy when there is one, else the original link. */
export function attachmentHref(file: ClassworkFile, copies: Pick<ClassworkFileRow, "id" | "url">[], fileBase: string): { href: string; stored: boolean; copyId: string | null } {
  const copy = copies.find((c) => c.url === file.url);
  return copy ? { href: `${fileBase}/${copy.id}`, stored: true, copyId: copy.id } : { href: file.url, stored: false, copyId: null };
}

export const statusTone = (status: string): "red" | "green" | "gray" => (/missing/i.test(status) ? "red" : /turned in|graded|returned/i.test(status) ? "green" : "gray");

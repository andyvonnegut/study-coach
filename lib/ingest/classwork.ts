import { addDays, weekday } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFile, ClassworkKind, ClassworkRow } from "@/lib/types";

/**
 * The Classwork tab of a Google Classroom course, as read off the page by
 * scripts/classwork-scrape.js: one entry per item, with the texts and links
 * exactly as Classroom shows them. Everything here turns that into rows of the
 * `classwork` table; nothing calls a model.
 */
export type ScrapedLink = { label: string; url: string; mine?: boolean };
export type ScrapedItem = {
  id: string;
  pos: number;
  topic?: string | null;
  title?: string;
  /** The collapsed row: kind ("Assignment", "Material"), title, then the due or posted date. */
  head?: string[];
  /** "Posted Dec 9" or "Posted Sep 9 (Edited Oct 22)". Materials show it in the row instead. */
  posted?: string | null;
  /** What sits next to the posted date: "Turned in", "Missing", a grade. */
  status?: string[];
  description?: string;
  links?: ScrapedLink[];
  /** Every visible line of the opened item, to recover the title of a link card. */
  text?: string[];
  /** Set when the item's details could not be opened: only the row is known. */
  error?: string;
};
export type ScrapedCourse = { id: string; name: string; items: ScrapedItem[]; note?: string };
export type ClassworkExport = { scraped_at: string; courses: ScrapedCourse[] };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/**
 * A date as Classroom writes it: "Dec 9", "Dec 9, 8:51 PM", "Sep 3, 2025",
 * "Tomorrow, 11:59 PM", "Friday", or only a time for something posted today.
 * Classroom leaves the year out when it is the current one. A bare weekday is
 * the coming one for a due date and the last one for a posted date.
 */
export function classroomDate(text: string | null | undefined, today: string, looking: "ahead" | "back" = "back"): string | null {
  const t = (text ?? "").replace(/^\s*(due|posted|edited|last edited)\s*/i, "").trim().toLowerCase();
  if (!t || t.startsWith("no due date")) return null;
  const named = t.match(/\b([a-z]{3})[a-z]*\.? (\d{1,2})(?:,? (\d{4}))?/);
  if (named && MONTHS.includes(named[1])) return iso(named[3] ? Number(named[3]) : Number(today.slice(0, 4)), MONTHS.indexOf(named[1]) + 1, Number(named[2]));
  if (t.startsWith("today")) return today;
  if (t.startsWith("tomorrow")) return addDays(today, 1);
  if (t.startsWith("yesterday")) return addDays(today, -1);
  const day = WEEKDAYS.findIndex((w) => t.startsWith(w));
  if (day >= 0) {
    const gap = (day - weekday(today) + 7) % 7;
    return looking === "ahead" ? addDays(today, gap) : addDays(today, gap === 0 ? 0 : gap - 7);
  }
  return /^\d{1,2}:\d{2}/.test(t) ? today : null;
}

function kindOf(label: string | undefined): ClassworkKind {
  const l = (label ?? "").toLowerCase();
  if (l.includes("material")) return "material";
  if (l.includes("quiz")) return "quiz";
  if (l.includes("question")) return "question";
  return "assignment";
}

/** Drop the parts of a link that only say which Google account was looking. */
export function cleanUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const key of ["authuser", "usp"]) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return url.trim();
  }
}

const IS_ITEM_LINK = /classroom\.google\.com\/(?:u\/\d+\/)?c\/[^/]+\/[a-z]+\/[^/]+/;
const IS_GRADE = /^\d+(?:\.\d+)?\s*\/\s*\d+|\bpoints?\b/i;

function files(links: ScrapedLink[], text: string[]): ClassworkFile[] {
  const out = new Map<string, ClassworkFile>();
  for (const link of links) {
    const label = link.label.match(/^Attachment:\s*([\s\S]*)$/)?.[1];
    if (label === undefined) continue; // "View instructions" and links written into the text
    const url = cleanUrl(link.url);
    if (out.has(url)) continue; // each card links twice: the title and the thumbnail
    const typed = label.match(/^([^:]{1,40}):\s+([\s\S]+)$/);
    if (typed) {
      out.set(url, { title: typed[2].trim(), kind: typed[1].trim(), url });
      continue;
    }
    // A web link is labelled with its address; the card shows the page's title on the line above it.
    const address = label.replace(/^Link to\s*/i, "").trim();
    const at = text.indexOf(address);
    const host = (() => {
      try {
        return new URL(url).host.replace(/^www\./, "");
      } catch {
        return address;
      }
    })();
    out.set(url, { title: at > 0 ? text[at - 1] : host, kind: "Link", url });
  }
  return [...out.values()];
}

export type ClassworkInput = Omit<ClassworkRow, "id" | "class_id" | "first_seen" | "last_seen" | "created_at" | "updated_at"> & {
  /** Only the collapsed row was read: keep whatever details are already on record. */
  partial: boolean;
};

/** One scraped item as a table row. `today` is the day the page was read. */
export function classworkFromScrape(item: ScrapedItem, courseUrl: string | null, today: string): ClassworkInput | null {
  const head = item.head ?? [];
  const title = (item.title || head[1] || "").trim();
  if (!item.id || !title) return null;
  const links = item.links ?? [];
  const posted = item.posted ?? head.find((h) => /^posted/i.test(h)) ?? null;
  const status = (item.status ?? []).map((s) => s.trim()).filter(Boolean);
  const own = links.find((l) => !l.mine && !l.label.startsWith("Attachment:") && IS_ITEM_LINK.test(l.url));
  return {
    external_id: item.id,
    kind: kindOf(head[0]),
    topic: item.topic?.trim() || null,
    position: item.pos,
    title: title.slice(0, 500),
    description: (item.description ?? "").trim(),
    posted_date: classroomDate(posted?.split("(")[0], today),
    // an edited material shows "Edited Dec 9" in its row in place of the posted date
    edited_date: classroomDate(posted?.match(/\(\s*(?:last )?edited ([^)]+)\)/i)?.[1] ?? head.find((h) => /^edited/i.test(h)), today),
    due_date: classroomDate(head.find((h) => /^due\b/i.test(h)), today, "ahead"),
    classroom_status: status.find((s) => !IS_GRADE.test(s)) ?? null,
    grade: status.find((s) => IS_GRADE.test(s)) ?? null,
    materials: files(links.filter((l) => !l.mine), item.text ?? []),
    submitted: files(links.filter((l) => l.mine), item.text ?? []),
    source_url: own ? cleanUrl(own.url) : courseUrl,
    partial: Boolean(item.error),
  };
}

const ROW_FIELDS = ["kind", "topic", "position", "title", "due_date"] as const;
const DETAIL_FIELDS = ["description", "posted_date", "edited_date", "classroom_status", "grade", "materials", "submitted", "source_url"] as const;

export type ClassworkResult = { created: number; updated: number; unchanged: number };

/**
 * Store one course's Classwork tab. An item already on record is updated in
 * place when something about it changed; otherwise only its "last seen" date
 * moves. Items that have left the page stay: this is the record of the course.
 */
export async function upsertClasswork(classId: string, items: ClassworkInput[], day: string): Promise<ClassworkResult> {
  const existing = must(await db().from("classwork").select("*").eq("class_id", classId), "classwork") as ClassworkRow[];
  const byId = new Map(existing.map((r) => [r.external_id, r]));
  const out: ClassworkResult = { created: 0, updated: 0, unchanged: 0 };
  const fresh: Record<string, unknown>[] = [];
  const seenAgain: string[] = [];
  for (const { partial, ...item } of items) {
    const prev = byId.get(item.external_id);
    if (!prev) {
      if (fresh.some((f) => f.external_id === item.external_id)) continue;
      fresh.push({ ...item, class_id: classId, first_seen: day, last_seen: day });
      continue;
    }
    const patch: Record<string, unknown> = {};
    for (const key of partial ? ROW_FIELDS : [...ROW_FIELDS, ...DETAIL_FIELDS]) {
      if (JSON.stringify(prev[key] ?? null) !== JSON.stringify(item[key] ?? null)) patch[key] = item[key];
    }
    if (Object.keys(patch).length === 0) {
      if (prev.last_seen < day) seenAgain.push(prev.id);
      out.unchanged++;
      continue;
    }
    if (prev.last_seen < day) patch.last_seen = day;
    must(await db().from("classwork").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", prev.id).select("id"), "update classwork");
    out.updated++;
  }
  for (let i = 0; i < fresh.length; i += 100) must(await db().from("classwork").insert(fresh.slice(i, i + 100)).select("id"), "insert classwork");
  out.created = fresh.length;
  for (let i = 0; i < seenAgain.length; i += 100) must(await db().from("classwork").update({ last_seen: day }).in("id", seenAgain.slice(i, i + 100)).select("id"), "classwork last seen");
  return out;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The class a Classroom course belongs to: by course id, then by a name it has been seen under. */
export function classForCourse(classes: ClassRow[], course: { id: string; name: string }): ClassRow | null {
  return (
    classes.find((c) => c.external_id === course.id) ??
    classes.find((c) => !c.external_id && (same(c.name, course.name) || (c.aliases ?? []).some((a) => same(a, course.name)))) ??
    null
  );
}

export type CourseLoad = { course: string; className: string | null; items: number; unread: number; result: ClassworkResult | null; note: string | null };

/** Load a whole export. Courses that match no class are reported, not created. */
export async function loadClasswork(data: ClassworkExport, opts: { today: string; dryRun?: boolean; account?: string | null }): Promise<CourseLoad[]> {
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const out: CourseLoad[] = [];
  for (const course of data.courses) {
    const cls = classForCourse(classes, course);
    const courseUrl = `https://classroom.google.com/${opts.account ? `u/${opts.account}/` : ""}w/${course.id}/t/all`;
    const rows = course.items.map((i) => classworkFromScrape(i, courseUrl, opts.today)).filter((r): r is ClassworkInput => r !== null);
    const load: CourseLoad = { course: course.name, className: cls?.name ?? null, items: rows.length, unread: rows.filter((r) => r.partial).length, result: null, note: course.note ?? null };
    if (!cls) load.note = "no class with this Classroom course: add it under Classes first";
    else if (!opts.dryRun) load.result = await upsertClasswork(cls.id, rows, opts.today);
    out.push(load);
  }
  return out;
}

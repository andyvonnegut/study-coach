import { categorize } from "@/lib/classroom/category";
import { ANNOUNCEMENTS, courseKey, postTitle } from "@/lib/classroom/snapshot";
import { addDays, weekday } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkChangeKind, ClassworkFile, ClassworkKind, ClassworkRow } from "@/lib/types";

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
  /** The same item on the "Your work" page, the only place that shows the grade. */
  work?: ScrapedWork;
};
/** One row of a course's "Your work" page. */
export type ScrapedWork = { id: string; title?: string; earned: number | null; possible: number | null; notes?: string[] };
export type ScrapedCourse = {
  id: string;
  name: string;
  items: ScrapedItem[];
  /** The teacher's announcements on the Stream tab, in the same shape (head is ["Announcement"]). */
  posts?: ScrapedItem[];
  work?: ScrapedWork[];
  /** Where the course's "Your work" page is. */
  workPath?: string | null;
  note?: string;
};

/**
 * Put each "Your work" row on its Classwork item. Work that is on that page and
 * not among the items means the Classwork page was not read to the end.
 */
export function withWork(course: ScrapedCourse): { items: ScrapedItem[]; unlisted: ScrapedWork[] } {
  const work = new Map((course.work ?? []).map((w) => [w.id, w]));
  const ids = new Set(course.items.map((i) => i.id));
  return { items: course.items.map((i) => (work.has(i.id) ? { ...i, work: work.get(i.id) } : i)), unlisted: (course.work ?? []).filter((w) => !ids.has(w.id)) };
}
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

/** A date without a clock time is intentionally left untimed. */
export function classroomTime(label: string | undefined): string | null {
  const match = label?.match(/\b(\d{1,2}):([0-5]\d)\s*(am|pm)?$/i);
  if (!match) return null;
  const hour = Number(match[1]);
  const period = match[3]?.toLowerCase();
  if (period ? hour < 1 || hour > 12 : hour > 23) return null;
  const local = period ? hour % 12 + (period === "pm" ? 12 : 0) : hour;
  return `${String(local).padStart(2, "0")}:${match[2]}`;
}

function kindOf(label: string | undefined): ClassworkKind {
  const l = (label ?? "").toLowerCase();
  if (l.includes("announcement")) return "announcement";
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

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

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
    // A Drive file Classroom shows no type for (a photo straight from a phone) is labelled with its name alone.
    if (!/^Link to\b/i.test(label) && /^(drive|docs)\.google\.com$/.test(hostOf(url))) {
      const name = label.trim();
      out.set(url, { title: name, kind: /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(name) ? "Image" : /\.pdf$/i.test(name) ? "PDF" : "File", url });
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

export type ClassworkInput = Omit<ClassworkRow, "id" | "class_id" | "first_seen" | "last_seen" | "created_at" | "updated_at" | "category_locked" | "removed_at"> & {
  /** Only the collapsed row was read: keep whatever details are already on record. */
  partial: boolean;
};

/** One scraped item as a table row. `today` is the day the page was read. */
export function classworkFromScrape(item: ScrapedItem, courseUrl: string | null, today: string): ClassworkInput | null {
  const head = item.head ?? [];
  const kind = kindOf(head[0]);
  const deadline = head.find((h) => /^due\b/i.test(h));
  const due = classroomDate(deadline, today, "ahead");
  const links = item.links ?? [];
  const attached = files(links.filter((l) => !l.mine), item.text ?? []);
  // An announcement is read as its visible lines: what is left after the attachment cards is what the teacher wrote.
  const cards = new Set(attached.flatMap((f) => [f.title, f.kind ?? ""]));
  const said = kind === "announcement" ? (item.text ?? []).filter((t) => !cards.has(t) && !/^(add (class )?comment|\d+ class comments?)$/i.test(t)).join("\n") : (item.description ?? "").trim();
  const title = (item.title || head[1] || (kind === "announcement" ? postTitle(said) || attached[0]?.title || "" : "")).trim();
  if (!item.id || !title) return null;
  const posted = item.posted ?? head.find((h) => /^posted/i.test(h)) ?? null;
  const status = (item.status ?? []).map((s) => s.trim()).filter(Boolean);
  const work = item.work;
  const grade = work?.earned != null && work.possible != null ? `${work.earned}/${work.possible}` : null;
  const own = links.find((l) => !l.mine && !l.label.startsWith("Attachment:") && IS_ITEM_LINK.test(l.url));
  const row = {
    external_id: item.id,
    kind,
    topic: kind === "announcement" ? ANNOUNCEMENTS : item.topic?.trim() || null,
    position: item.pos,
    title: title.slice(0, 500),
    description: said,
    posted_date: classroomDate(posted?.split("(")[0], today),
    // an edited material shows "Edited Dec 9" in its row in place of the posted date
    edited_date: classroomDate(posted?.match(/\(\s*(?:last )?edited ([^)]+)\)/i)?.[1] ?? head.find((h) => /^edited/i.test(h)), today),
    due_date: due,
    due_time: due ? classroomTime(deadline) : null,
    classroom_status: status.find((s) => !IS_GRADE.test(s)) ?? work?.notes?.[0] ?? null,
    grade: grade ?? status.find((s) => IS_GRADE.test(s)) ?? null,
    points: work?.possible != null ? String(work.possible) : null,
    materials: attached,
    submitted: files(links.filter((l) => l.mine), item.text ?? []),
    // an announcement opens on the Stream tab, everything else on Classwork
    source_url: own ? cleanUrl(own.url) : kind === "announcement" ? (courseUrl?.replace(/\/w\/([^/]+)\/t\/all$/, "/c/$1") ?? null) : courseUrl,
    source_updated_at: null,
  };
  return { ...row, ...categorize(row), partial: Boolean(item.error) };
}

/** What identifies an attached file whichever way its link is written: the Drive id, or the address. */
export function fileKeyOf(url: string): string {
  try {
    const u = new URL(url);
    if (/(^|\.)google\.com$/.test(u.host)) {
      const id = u.pathname.match(/\/d\/(?:e\/)?([^/]+)/)?.[1] ?? u.searchParams.get("id");
      if (id) return `drive:${id}`;
    }
  } catch {
    // not an address: compare as written
  }
  return cleanUrl(url);
}

/** Keep the link already on record for a file that is still attached, so its stored copy stays attached to it. */
function steady(prev: ClassworkFile[], next: ClassworkFile[]): ClassworkFile[] {
  const known = new Map(prev.map((f) => [fileKeyOf(f.url), f]));
  return next.map((f) => {
    const before = known.get(fileKeyOf(f.url));
    return before ? { title: f.title || before.title, kind: f.kind ?? before.kind, url: before.url } : f;
  });
}

const sameLink = (a: string, b: string) => a.replace(/\/u\/\d+\//, "/") === b.replace(/\/u\/\d+\//, "/");
const squeeze = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
// The database hands JSON back with its keys in its own order: compare what is said, not how it is laid out.
const canon = (v: unknown) =>
  JSON.stringify(v ?? null, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x));
const differs = (a: unknown, b: unknown) => canon(a) !== canon(b);

const ROW_FIELDS = ["kind", "topic", "position", "title", "due_date", "due_time"] as const;
const DETAIL_FIELDS = ["description", "posted_date", "edited_date", "classroom_status", "grade", "points", "materials", "submitted", "source_url", "source_updated_at", "turned_in_at", "answer"] as const;
/** A collector that cannot see one of these says nothing about it: what is on record stays. */
const KEEP_WHEN_UNKNOWN = new Set<string>(["posted_date", "edited_date", "points", "source_url", "source_updated_at", "turned_in_at", "answer"]);
/** The database writes a time its own way ("+00:00" for "Z"): the same moment is not a change. */
const sameMoment = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && Date.parse(a) === Date.parse(b);

export type ClassworkChange = { classwork_id: string; kind: ClassworkChangeKind; from_value: string | null; to_value: string | null };
export type ClassworkResult = { created: number; updated: number; unchanged: number; removed: number; changes: ClassworkChange[] };

/**
 * Store one course's Classwork tab. An item already on record is updated in
 * place when something about it changed; otherwise only its "last seen" date
 * moves. What changed is written to `classwork_changes`, except on the first
 * load of a class, which is the starting point and not news.
 *
 *  - `complete`: the whole page was read, so an item on record that is not in
 *    it was taken down by the teacher. It is marked removed, never deleted.
 *  - `quiet`: record wording and attachment changes without calling them news
 *    (the first load from a different collector words things differently).
 *  - `silent`: nothing is news. For filling in history by hand.
 */
export async function upsertClasswork(classId: string, items: ClassworkInput[], day: string, opts: { complete?: boolean; quiet?: boolean; silent?: boolean } = {}): Promise<ClassworkResult> {
  const existing = must(await db().from("classwork").select("*").eq("class_id", classId), "classwork") as ClassworkRow[];
  const byId = new Map(existing.map((r) => [r.external_id, r]));
  const baseline = existing.length === 0;
  const out: ClassworkResult = { created: 0, updated: 0, unchanged: 0, removed: 0, changes: [] };
  const fresh: Record<string, unknown>[] = [];
  const seenAgain: string[] = [];
  const seen = new Set<string>();
  for (const { partial, ...item } of items) {
    seen.add(item.external_id);
    const prev = byId.get(item.external_id);
    if (!prev) {
      if (fresh.some((f) => f.external_id === item.external_id)) continue;
      fresh.push({ ...item, class_id: classId, first_seen: day, last_seen: day });
      continue;
    }
    const next: Record<string, unknown> = { ...item };
    if (!partial) {
      next.materials = steady(prev.materials, item.materials);
      next.submitted = steady(prev.submitted, item.submitted);
      if (squeeze(item.description) === squeeze(prev.description)) next.description = prev.description;
    }
    // The same item reached through another Google account slot (/u/2/) is the same link: keep the one that opens here.
    if (prev.source_url && item.source_url && sameLink(prev.source_url, item.source_url)) next.source_url = prev.source_url;
    const patch: Record<string, unknown> = {};
    for (const key of partial ? ROW_FIELDS : [...ROW_FIELDS, ...DETAIL_FIELDS]) {
      // Legacy snapshots omit the clock entirely. Keep it only on the same date.
      if (key === "due_time" && next[key] === undefined && prev.due_date === item.due_date) continue;
      if (next[key] == null && KEEP_WHEN_UNKNOWN.has(key)) continue;
      if (key === "turned_in_at" && sameMoment(prev[key], next[key])) continue;
      if (differs(prev[key], next[key])) patch[key] = next[key] ?? null;
    }
    if (prev.removed_at) patch.removed_at = null; // back on the page
    if (!prev.category_locked) {
      const cat = categorize({ kind: item.kind, title: item.title, topic: item.topic, due_date: item.due_date, materials: partial ? prev.materials : item.materials });
      if (cat.category !== prev.category) patch.category = cat.category;
      if (cat.optional !== prev.optional) patch.optional = cat.optional;
    }
    if (Object.keys(patch).length === 0) {
      if (prev.last_seen < day) seenAgain.push(prev.id);
      out.unchanged++;
      continue;
    }
    const note = (kind: ClassworkChangeKind, from: unknown, to: unknown) => out.changes.push({ classwork_id: prev.id, kind, from_value: from == null ? null : String(from), to_value: to == null ? null : String(to) });
    if ("classroom_status" in patch) note("status", prev.classroom_status, patch.classroom_status);
    if ("grade" in patch) note("grade", prev.grade, patch.grade);
    if ("due_date" in patch) note("due", prev.due_date, patch.due_date);
    if (!opts.quiet) {
      if ("title" in patch || "description" in patch || "topic" in patch) note("edited", "title" in patch ? prev.title : null, "title" in patch ? patch.title : null);
      const added = (["materials", "submitted"] as const).flatMap((k) =>
        k in patch ? (patch[k] as ClassworkFile[]).filter((f) => !prev[k].some((o) => fileKeyOf(o.url) === fileKeyOf(f.url))).map((f) => f.title) : [],
      );
      if (added.length) note("attachments", null, added.join("; ").slice(0, 500));
    }
    if (prev.last_seen < day) patch.last_seen = day;
    must(await db().from("classwork").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", prev.id).select("id"), "update classwork");
    // sorting, dates filled in and the category are bookkeeping, not an update anyone would notice
    const quietKeys = new Set(["position", "posted_date", "edited_date", "source_url", "source_updated_at", "turned_in_at", "answer", "points", "category", "optional", "kind", "last_seen"]);
    if (Object.keys(patch).every((k) => quietKeys.has(k))) out.unchanged++;
    else out.updated++;
  }
  for (let i = 0; i < fresh.length; i += 100) {
    const rows = must(await db().from("classwork").insert(fresh.slice(i, i + 100)).select("*"), "insert classwork") as ClassworkRow[];
    if (!baseline) for (const r of rows) out.changes.push({ classwork_id: r.id, kind: "new", from_value: null, to_value: r.classroom_status });
  }
  out.created = fresh.length;
  for (let i = 0; i < seenAgain.length; i += 100) must(await db().from("classwork").update({ last_seen: day }).in("id", seenAgain.slice(i, i + 100)).select("id"), "classwork last seen");
  if (opts.complete) {
    const gone = existing.filter((r) => !r.removed_at && !seen.has(r.external_id));
    if (gone.length) {
      must(await db().from("classwork").update({ removed_at: new Date().toISOString() }).in("id", gone.map((r) => r.id)).select("id"), "classwork removed");
      for (const r of gone) out.changes.push({ classwork_id: r.id, kind: "removed", from_value: null, to_value: null });
      out.removed = gone.length;
    }
  }
  if (opts.silent) out.changes = [];
  for (let i = 0; i < out.changes.length; i += 200) {
    must(await db().from("classwork_changes").insert(out.changes.slice(i, i + 200).map((c) => ({ ...c, class_id: classId, day }))).select("id"), "classwork changes");
  }
  return out;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The class a Classroom course belongs to: by course id, then by a name it has been seen under. */
export function classForCourse(classes: ClassRow[], course: { id: string; name: string }): ClassRow | null {
  return (
    classes.find((c) => c.external_id && courseKey(c.external_id) === courseKey(course.id)) ??
    classes.find((c) => !c.external_id && (same(c.name, course.name) || (c.aliases ?? []).some((a) => same(a, course.name)))) ??
    null
  );
}

export type CourseLoad = { course: string; className: string | null; items: number; unread: number; graded: number; result: ClassworkResult | null; note: string | null };

/** Load a whole export, as history: nothing in it is reported as news. Courses that match no class are reported, not created. */
export async function loadClasswork(data: ClassworkExport, opts: { today: string; dryRun?: boolean; account?: string | null }): Promise<CourseLoad[]> {
  const classes = must(await db().from("classes").select("*"), "classes") as ClassRow[];
  const out: CourseLoad[] = [];
  for (const course of data.courses) {
    const cls = classForCourse(classes, course);
    const courseUrl = `https://classroom.google.com/${opts.account ? `u/${opts.account}/` : ""}w/${course.id}/t/all`;
    const { items: listed, unlisted } = withWork(course);
    const items = [...listed, ...(course.posts ?? []).map((p, i) => ({ ...p, pos: 1000 + i }))];
    const rows = items.map((i) => classworkFromScrape(i, courseUrl, opts.today)).filter((r): r is ClassworkInput => r !== null);
    const load: CourseLoad = { course: course.name, className: cls?.name ?? null, items: rows.length, unread: rows.filter((r) => r.partial).length, graded: rows.filter((r) => r.grade).length, result: null, note: course.note ?? null };
    if (unlisted.length) load.note = [load.note, `${unlisted.length} on "Your work" and not on the Classwork page`].filter(Boolean).join("; ");
    if (!cls) load.note = "no class with this Classroom course: add it under Classes first";
    else if (!opts.dryRun) load.result = await upsertClasswork(cls.id, rows, opts.today, { silent: true });
    out.push(load);
  }
  return out;
}

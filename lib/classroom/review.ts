import type Anthropic from "@anthropic-ai/sdk";
import { addDays } from "@/lib/dates";
import { fileKeyOf } from "@/lib/ingest/classwork";
import { BUCKET, db, must } from "@/lib/supabase/admin";
import type { ClassworkFileRow, ClassworkRow } from "@/lib/types";
import { CATEGORY_LABEL } from "./category";

/**
 * What the teacher attached in Classroom (board notes, study guides, worksheets,
 * slides) says more about what the class is doing than the item's title does.
 * The class-notes review is shown each stored copy once, a few at a time, oldest
 * first so the notes follow the order things were taught in.
 */

/** Files in one review. Twenty image and document blocks is where the API's stricter size rule starts. */
export const FILES_PER_REVIEW = 12;
/** Older material than this is history: it stays on the Classwork page and is not read into the notes. */
export const REVIEW_WINDOW_DAYS = 45;
const MAX_IMAGE_BYTES = 7_000_000; // 10 MB once base64-encoded
const MAX_PDF_BYTES = 8_000_000;
const MAX_PDFS = 4; // a slide deck costs far more to read than a photo
const MAX_TOTAL_BYTES = 24_000_000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** A stored copy the model can be shown: a PDF or a photo, within the size the API takes. */
export function isReadable(file: Pick<ClassworkFileRow, "content_type" | "bytes">): boolean {
  const type = file.content_type ?? "";
  const size = file.bytes ?? 0;
  return type === "application/pdf" ? size <= MAX_PDF_BYTES : IMAGE_TYPES.has(type) && size <= MAX_IMAGE_BYTES;
}

export type ReviewFile = { file: ClassworkFileRow; item: Pick<ClassworkRow, "id" | "title" | "topic" | "category" | "posted_date" | "due_date"> & Partial<Pick<ClassworkRow, "kind" | "description">> };
export type ReviewPick = { send: ReviewFile[]; waiting: number };

type Candidate = ReviewFile & { day: string };

/** Which stored copies to show next. Pure, so the choice can be tested without storage. */
export function pickForReview(rows: ClassworkRow[], files: ClassworkFileRow[], today: string): ReviewPick {
  const since = addDays(today, -REVIEW_WINDOW_DAYS);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const candidates: Candidate[] = [];
  for (const file of files) {
    if (file.reviewed_at) continue;
    const item = byId.get(file.classwork_id);
    if (!item || item.removed_at || item.category === "resource") continue;
    // what the teacher attached, not what the student handed in
    if (!item.materials.some((m) => fileKeyOf(m.url) === fileKeyOf(file.url))) continue;
    if (!isReadable(file)) continue;
    const day = item.posted_date ?? item.edited_date ?? item.first_seen;
    if (day < since) continue;
    candidates.push({ file, item, day });
  }
  candidates.sort((a, b) => a.day.localeCompare(b.day) || a.item.title.localeCompare(b.item.title) || a.file.title.localeCompare(b.file.title));
  const send: ReviewFile[] = [];
  let bytes = 0;
  let pdfs = 0;
  for (const c of candidates) {
    if (send.length >= FILES_PER_REVIEW) break;
    const isPdf = c.file.content_type === "application/pdf";
    if (isPdf && pdfs >= MAX_PDFS) continue;
    if (bytes + (c.file.bytes ?? 0) > MAX_TOTAL_BYTES) continue;
    bytes += c.file.bytes ?? 0;
    if (isPdf) pdfs++;
    send.push({ file: c.file, item: c.item });
  }
  return { send, waiting: candidates.length - send.length };
}

export async function filesToReview(classId: string, today: string): Promise<ReviewPick> {
  const rows = must(await db().from("classwork").select("*").eq("class_id", classId), "classwork") as ClassworkRow[];
  if (!rows.length) return { send: [], waiting: 0 };
  const files: ClassworkFileRow[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    files.push(...(must(await db().from("classwork_files").select("*").is("reviewed_at", null).in("classwork_id", rows.slice(i, i + 200).map((r) => r.id)), "classwork files") as ClassworkFileRow[]));
  }
  return pickForReview(rows, files, today);
}

/** How many of the teacher's files are still to be read into the class notes, over every class that is switched on. */
export async function filesAwaitingReview(today: string): Promise<number> {
  const classes = must(await db().from("classes").select("id").eq("active", true), "classes") as { id: string }[];
  let n = 0;
  for (const c of classes) {
    const pick = await filesToReview(c.id, today);
    n += pick.send.length + pick.waiting;
  }
  return n;
}

/** One line per file for the prompt, numbered the way the file blocks are labelled. */
export function describeFiles(files: ReviewFile[]): string[] {
  return files.map(({ file, item }, i) => {
    const post = item.kind === "announcement";
    // What the teacher wrote beside the file ("my finished notes", "homework: the odd questions") says what it is for.
    const said = (item.description ?? "").replace(/\s+/g, " ").trim();
    const words = said && (post || said !== item.title) ? `. The teacher wrote: "${said.slice(0, 500)}${said.length > 500 ? "…" : ""}"` : "";
    const from = post ? "an announcement from the teacher" : `[${CATEGORY_LABEL[item.category]}] ${item.title}${item.topic ? `, unit: ${item.topic}` : ""}`;
    return `Attachment ${i + 1}: "${file.title}" from ${from}${item.posted_date ? `, posted ${item.posted_date}` : ""}${item.due_date ? `, due ${item.due_date}` : ""}${words}`;
  });
}

/** The files as message content, each after a line saying which one it is. A copy that cannot be read is left out and named. */
export async function attachmentBlocks(files: ReviewFile[], opts: { labels?: string[] } = {}): Promise<{ blocks: Anthropic.ContentBlockParam[]; sent: ReviewFile[]; unreadable: ReviewFile[] }> {
  const blocks: Anthropic.ContentBlockParam[] = [];
  const sent: ReviewFile[] = [];
  const unreadable: ReviewFile[] = [];
  const labels = opts.labels ?? describeFiles(files);
  for (const [i, f] of files.entries()) {
    const { data, error } = await db().storage.from(BUCKET).download(f.file.storage_path);
    if (error || !data) {
      unreadable.push(f);
      continue;
    }
    const base64 = Buffer.from(await data.arrayBuffer()).toString("base64");
    blocks.push({ type: "text", text: `${opts.labels?labels[i]:labels[i].replace(/^Attachment \d+/, "Attachment "+(sent.length+1))}:` });
    if (f.file.content_type === "application/pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } });
    else blocks.push({ type: "image", source: { type: "base64", media_type: f.file.content_type as "image/jpeg" | "image/png" | "image/gif" | "image/webp", data: base64 } });
    sent.push(f);
  }
  return { blocks, sent, unreadable };
}

export async function markReviewed(files: ReviewFile[]): Promise<void> {
  if (!files.length) return;
  must(await db().from("classwork_files").update({ reviewed_at: new Date().toISOString() }).in("id", files.map((f) => f.file.id)).select("id"), "mark reviewed");
}

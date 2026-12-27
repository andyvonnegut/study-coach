import { z } from "zod";
import { attachmentBlocks, type ReviewFile } from "@/lib/classroom/review";
import { ANNOUNCEMENTS } from "@/lib/classroom/snapshot";
import { dayOf } from "@/lib/classroom/view";
import { env } from "@/lib/env";
import { fileKeyOf } from "@/lib/ingest/classwork";
import { sha256 } from "@/lib/ingest/hash";
import { callStructured, modelFor } from "@/lib/llm";
import { classifyLlmError, PIPELINE_STOP, type LlmErrorCode } from "@/lib/llm-errors";
import { lessonFiles } from "@/lib/practice/lessons";
import { outlineFiles, outlinesFor } from "@/lib/practice/outline";
import { DATA_ONLY_RULE } from "@/lib/prompts/shared";
import type { StepContext, StepResult } from "@/lib/pipeline/types";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, ClassworkRow, CurriculumNoteRow, LessonOutlineRow } from "@/lib/types";

/**
 * What each Classroom post was about, for the parent's Curriculum page: the
 * chapter and section it belongs to and a line or two on what the class did.
 * A post is read once, with the teacher's files, and again only when its
 * wording or its files change.
 */

export const version = "curriculum-v1";
export const ACTIVITIES = ["notes", "classwork", "practice", "review", "assignment", "assessment", "project", "reading", "notice"] as const;

/** Teacher files read for one post: the first few say what it is about, and a post can carry a dozen photos. */
export const FILES_PER_POST = 3;
const POSTS_WITH_FILES = 4;
const POSTS_TEXT_ONLY = 12;
const MAX_PDFS = 4;
/** Files travel base64-encoded, a third larger, inside one request. */
const MAX_BATCH_BYTES = 15_000_000;
/** Classes worked on at the same time. One class is never read in two requests at once, so its chapter names stay the same. */
const CLASSES_AT_ONCE = 3;
const SAID_CHARS = 1500;

export const noteSchema = z.object({
  number: z.number().int(),
  chapter: z.string().nullable().describe("The unit, module or chapter, as this teacher numbers and names it. Null for class business."),
  section: z.string().describe("The lesson or part within the chapter, at most ten words"),
  summary: z.string().describe("One or two plain sentences on what the class did and what it covers"),
  activity: z.enum(ACTIVITIES),
});
export const batchSchema = z.object({ notes: z.array(noteSchema) });
export type Note = z.infer<typeof noteSchema>;

export const system = `You keep a parent's record of what one school class has been studying, post by post. Each numbered post is something the teacher put in Google Classroom: an announcement on the Stream, lesson notes, a material, a practice game, an assignment or a test. Some come with the teacher's files (photos of board notes, slides, worksheets, readings), each labelled with the post it belongs to.

${DATA_ONLY_RULE}

Return exactly one note for every numbered post, with its number.
- chapter: the unit, module or chapter the post belongs to, as this teacher numbers and names it, followed by a few words on what it is about when the titles or files show that: "Unit 3: Fractions", "Chapter 4: The Storm", "Topic 2.5: Weather". When an entry in <known_chapters> is the same unit, copy it exactly. A post about a book the class is reading belongs to that book, or to its chapter when one is named. Use null only for class business that teaches nothing: supplies, schedules, forms, sign-ups, greetings.
- section: the lesson or part within the chapter, with its number when the teacher gives one: "3.2 Adding fractions with unlike denominators". Leave out words such as "Notes", "Guided Notes", "Day 2", "Assignment" and dates. At most ten words.
- summary: one or two plain sentences telling a parent what the class did or was asked to do and what it covers: the method, idea, reading or question, in the teacher's own terms. Take it from the files and the teacher's words. For an assignment or a test say what it covers, not how to hand it in. Never give the answer to a question. If nothing but a title is known, say what the title shows and no more. Do not invent content.
- activity: notes (lesson notes, slides, board work), classwork (work done in class), practice (practice problems or a review game), review (revision before a test), assignment (work to hand in), assessment (a test or quiz), project, reading, notice (class business).`;

const squeeze = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The teacher's files on a post that are read for its note. */
export const postFiles = (row: Pick<ClassworkRow, "id" | "materials">, files: ClassworkFileRow[]): ClassworkFileRow[] => lessonFiles(row, files).slice(0, FILES_PER_POST);

export function fingerprint(row: ClassworkRow, files: ClassworkFileRow[]): string {
  return sha256(
    JSON.stringify([
      version,
      row.kind,
      row.title,
      row.topic,
      squeeze(row.description),
      row.posted_date,
      row.due_date,
      row.materials.map((m) => [fileKeyOf(m.url), m.title]),
      postFiles(row, files).map((f) => `${f.id}@${f.fetched_at}`),
    ]),
  );
}

/** A Classroom topic that names a unit. Announcements all sit under one heading the app gave them. */
export const unitTopic = (row: Pick<ClassworkRow, "topic" | "kind">): string | null => (row.kind !== "announcement" && row.topic && row.topic !== ANNOUNCEMENTS ? row.topic : null);

export type Job = { row: ClassworkRow; files: ClassworkFileRow[]; fingerprint: string };
export type Course = {
  cls: Pick<ClassRow, "id" | "name" | "subject">;
  jobs: Job[];
  /** Chapter names already in use, most recent first. */
  chapters: string[];
  /** The chapter each Classroom topic was filed under. */
  byTopic: Map<string, string>;
  outlines: Map<string, LessonOutlineRow>;
};

async function chunked<T>(ids: string[], load: (part: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 200) out.push(...(must(await load(ids.slice(i, i + 200)), what) as T[]));
  return out;
}

/** One class: the posts that have no note, or whose words or files changed since their note, newest first. */
export async function loadCourse(cls: Pick<ClassRow, "id" | "name" | "subject">): Promise<Course> {
  const rows = must(await db().from("classwork").select("*").eq("class_id", cls.id).is("removed_at", null), "classwork") as ClassworkRow[];
  const ids = rows.map((r) => r.id);
  const files = await chunked<ClassworkFileRow>(ids, (part) => db().from("classwork_files").select("*").in("classwork_id", part), "classwork files");
  const notes = await chunked<CurriculumNoteRow>(ids, (part) => db().from("curriculum_notes").select("*").in("classwork_id", part), "curriculum notes");
  const noteOf = new Map(notes.map((n) => [n.classwork_id, n]));
  const jobs: Job[] = [];
  for (const row of rows) {
    const mine = postFiles(row, files);
    const hash = fingerprint(row, files);
    if (noteOf.get(row.id)?.fingerprint !== hash) jobs.push({ row, files: mine, fingerprint: hash });
  }
  jobs.sort((a, b) => dayOf(b.row).localeCompare(dayOf(a.row)) || a.row.position - b.row.position);

  const byDay = [...rows].sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
  const chapters: string[] = [];
  const byTopic = new Map<string, string>();
  for (const row of byDay) {
    const chapter = noteOf.get(row.id)?.chapter;
    if (!chapter) continue;
    if (!chapters.includes(chapter)) chapters.push(chapter);
    const topic = unitTopic(row);
    if (topic && !byTopic.has(topic)) byTopic.set(topic, chapter);
  }
  const outlines = jobs.length ? await outlinesFor(jobs.map((j) => j.row.id)) : new Map<string, LessonOutlineRow>();
  return { cls, jobs, chapters, byTopic, outlines };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** A lesson already read for practice: its outline says what the files say, so they are not read twice. */
function outlineFor(course: Course, job: Job): LessonOutlineRow | null {
  const o = course.outlines.get(job.row.id);
  return o && job.files.length > 0 && same(o.files, outlineFiles(job.files)) ? o : null;
}
const toSend = (course: Course, job: Job): ClassworkFileRow[] => (outlineFor(course, job) ? [] : job.files);

/** The next posts to read together: a few with their files, or a dozen that have only words. */
export function nextBatch(course: Course): Job[] {
  const first = course.jobs[0];
  if (!first) return [];
  if (toSend(course, first).length === 0) return course.jobs.filter((j) => toSend(course, j).length === 0).slice(0, POSTS_TEXT_ONLY);
  const batch: Job[] = [];
  let bytes = 0;
  let pdfs = 0;
  for (const job of course.jobs) {
    if (batch.length >= POSTS_WITH_FILES) break;
    const files = toSend(course, job);
    if (!files.length) continue;
    const size = files.reduce((n, f) => n + (f.bytes ?? 0), 0);
    const mine = files.filter((f) => f.content_type === "application/pdf").length;
    // the newest post always goes, however large: one that cannot be read is then written from its words
    if (batch.length && (bytes + size > MAX_BATCH_BYTES || pdfs + mine > MAX_PDFS)) continue;
    batch.push(job);
    bytes += size;
    pdfs += mine;
  }
  return batch;
}

function describe(course: Course, job: Job, number: number, shown: number) {
  const { row } = job;
  const said = squeeze(row.description);
  const outline = outlineFor(course, job)?.outline;
  return {
    number,
    date: dayOf(row),
    where: row.kind === "announcement" ? "Stream announcement" : `Classwork ${row.kind}`,
    classroom_topic: unitTopic(row),
    title: row.title,
    teacher_wrote: said && said !== row.title ? said.slice(0, SAID_CHARS) : null,
    attached: row.materials.map((m) => (m.kind ? `${m.title} (${m.kind})` : m.title)),
    due: row.due_date,
    files_shown: shown,
    ...(outline ? { lesson_read_earlier: { taught: outline.taught, skills: outline.skills.map((s) => s.name) } } : {}),
  };
}

/** One request for a batch; nothing is stored. Throws when the reply does not cover every post. */
export async function ask(course: Course, jobs: Job[], withFiles: boolean): Promise<{ notes: Note[]; read: number[] }> {
  const review: (ReviewFile & { post: number })[] = withFiles ? jobs.flatMap((job, i) => toSend(course, job).map((file) => ({ file, item: job.row, post: i }))) : [];
  const labels = review.map((r) => `Post ${r.post + 1}, file "${r.file.title}"`);
  const attached = review.length ? await attachmentBlocks(review, { labels }) : { blocks: [], sent: [] as ReviewFile[] };
  const read = jobs.map((job) => attached.sent.filter((s) => s.item.id === job.row.id).length);
  const text = `Class: ${course.cls.name}${course.cls.subject ? ` (${course.cls.subject})` : ""}

<known_chapters>
${course.chapters.length ? course.chapters.map((c) => `- ${c}`).join("\n") : "(none yet)"}
</known_chapters>

<import>
${JSON.stringify(jobs.map((job, i) => describe(course, job, i + 1, read[i])))}
</import>`;
  const out = await callStructured({
    purpose: "curriculum",
    tier: "tutor",
    promptVersion: version,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    content: attached.blocks.length ? [...attached.blocks, { type: "text", text }] : text,
    schema: batchSchema,
    effort: "low",
    maxTokens: 4000,
    timeoutMs: attached.blocks.length ? 90_000 : 60_000,
  });
  const notes = jobs.map((_, i) => {
    const hit = out.notes.filter((n) => n.number === i + 1);
    if (hit.length !== 1) throw new Error("Incomplete curriculum reply");
    return hit[0];
  });
  return { notes, read };
}

const key = (s: string) => squeeze(s).toLowerCase();

/** Keep one spelling per chapter: the one its Classroom topic already has, else one already in use for this class. */
export function settleChapter(course: Pick<Course, "chapters" | "byTopic">, row: Pick<ClassworkRow, "topic" | "kind">, proposed: string | null): string | null {
  const topic = unitTopic(row);
  let chapter = squeeze(proposed) || null;
  if (topic) chapter = course.byTopic.get(topic) ?? chapter ?? topic;
  if (!chapter) return null;
  chapter = course.chapters.find((c) => key(c) === key(chapter!)) ?? chapter;
  if (!course.chapters.includes(chapter)) course.chapters.unshift(chapter);
  if (topic && !course.byTopic.has(topic)) course.byTopic.set(topic, chapter);
  return chapter;
}

async function store(course: Course, jobs: Job[], reply: { notes: Note[]; read: number[] }): Promise<void> {
  // oldest first, so a unit is named by the post that opened it when several arrive together
  const order = jobs.map((_, i) => i).sort((a, b) => dayOf(jobs[a].row).localeCompare(dayOf(jobs[b].row)));
  const rows: Omit<CurriculumNoteRow, "created_at">[] = [];
  for (const i of order) {
    const { row, fingerprint: hash } = jobs[i];
    const n = reply.notes[i];
    rows.push({
      classwork_id: row.id,
      fingerprint: hash,
      chapter: settleChapter(course, row, n.chapter),
      section: squeeze(n.section) || row.title,
      summary: squeeze(n.summary),
      activity: n.activity,
      files_read: reply.read[i],
      model: modelFor("tutor"),
      prompt_version: version,
    });
  }
  const ids = rows.map((r) => r.classwork_id);
  await db().from("curriculum_notes").delete().in("classwork_id", ids);
  must(await db().from("curriculum_notes").insert(rows).select("classwork_id"), "store curriculum notes");
  course.jobs = course.jobs.filter((j) => !ids.includes(j.row.id));
}

/** Problems that pass by themselves: the post is tried again on the next run, with its files. */
const TRY_LATER: LlmErrorCode[] = [...PIPELINE_STOP, "rate_limited", "overloaded"];

/**
 * Read one batch and store its notes. A batch the model cannot take with its
 * files (a scan too long, a file it will not open) is read a post at a time,
 * and a single post that still fails is written from its words alone, so one
 * bad file never holds up a class.
 */
export async function writeBatch(course: Course, jobs: Job[]): Promise<{ written: number; textOnly: number }> {
  const hasFiles = jobs.some((j) => toSend(course, j).length > 0);
  try {
    await store(course, jobs, await ask(course, jobs, true));
    return { written: jobs.length, textOnly: 0 };
  } catch (e) {
    const err = classifyLlmError(e);
    if (TRY_LATER.includes(err.code) || !hasFiles) throw err;
    if (jobs.length > 1) {
      const total = { written: 0, textOnly: 0 };
      for (const job of jobs) {
        const one = await writeBatch(course, [job]);
        total.written += one.written;
        total.textOnly += one.textOnly;
      }
      return total;
    }
    await store(course, jobs, await ask(course, jobs, false));
    return { written: 1, textOnly: 1 };
  }
}

/** What the summaries have cost since the 1st (UTC). */
async function spentThisMonth(): Promise<number> {
  const first = `${new Date().toISOString().slice(0, 7)}-01`;
  const rows = must(await db().from("llm_usage").select("cost_usd").eq("purpose", "curriculum").gte("day", first), "curriculum spend") as { cost_usd: number | string }[];
  return rows.reduce((sum, r) => sum + Number(r.cost_usd), 0);
}

/**
 * Write the notes that are missing, a few classes at a time, until none are
 * left or the run is out of time. Safe to run twice: a post with a current
 * note is skipped.
 */
export async function curriculumStep(ctx: Pick<StepContext, "outOfTime" | "blockIfFatal">): Promise<StepResult> {
  const result: StepResult = { counts: { written: 0, text_only: 0, left: 0 }, errors: [], more: false };
  // Switched-on classes first: they are the ones a parent looks at most.
  const classes = must(await db().from("classes").select("id, name, subject, active").order("name"), "classes") as (Pick<ClassRow, "id" | "name" | "subject"> & { active: boolean })[];
  const queue = [...classes].sort((a, b) => Number(b.active) - Number(a.active));
  const cap = env.curriculumMonthlyUsd();
  let stop = false;
  let capped = false;
  let left = 0;

  async function work(cls: Pick<ClassRow, "id" | "name" | "subject">) {
    const course = await loadCourse(cls);
    try {
      while (course.jobs.length && !stop) {
        if (ctx.outOfTime()) break;
        if ((await spentThisMonth()) >= cap) {
          stop = true;
          capped = true;
          result.errors.push(`Curriculum summaries are paused: this month's $${cap.toFixed(0)} limit for them is used (CURRICULUM_MONTHLY_USD).`);
          break;
        }
        const done = await writeBatch(course, nextBatch(course));
        result.counts.written += done.written;
        result.counts.text_only += done.textOnly;
      }
    } catch (e) {
      if (ctx.blockIfFatal(e)) stop = true;
      else result.errors.push(`${cls.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    left += course.jobs.length;
  }

  async function worker() {
    for (let cls = queue.shift(); cls; cls = queue.shift()) {
      if (stop || ctx.outOfTime()) {
        left += (await loadCourse(cls)).jobs.length;
        continue;
      }
      await work(cls);
    }
  }
  await Promise.all(Array.from({ length: CLASSES_AT_ONCE }, worker));
  result.counts.left = left;
  // Once the month's limit is used there is nothing for another pass to do.
  result.more = left > 0 && !capped;
  return result;
}

import { z } from "zod";
import { attachmentBlocks, type ReviewFile } from "@/lib/classroom/review";
import { callStructured, modelFor } from "@/lib/llm";
import { DATA_ONLY_RULE } from "@/lib/prompts/shared";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkFileRow, ClassworkRow, LessonOutline, LessonOutlineRow, QuestionSetRow } from "@/lib/types";
import { FILES_DIRECT, lessonIdsOf, lessonWords, loadLessons, sourceFiles } from "./lessons";

/**
 * What one lesson taught, in a few lines. A review of a whole term cannot be
 * shown every photo of every board, so each lesson is read once and the
 * review is written from these.
 */

export const OutlineSchema = z.object({
  taught: z.string().describe("What this lesson taught, in two to four plain sentences"),
  skills: z.array(z.object({ name: z.string(), what: z.string().describe("One line: what the student should be able to do") })),
  example_types: z.array(z.string()).describe("The kinds of worked example or exercise shown, one line each, without their numbers"),
  vocabulary: z.array(z.string()),
});

export const outlinePrompt = {
  id: "lesson-outline",
  version: "lesson-outline-v1",
  system: `You read one lesson a teacher posted for a middle or high-school class (photos of board notes, guided notes, slides, a handout) and record what it taught, so that review questions can be written later without the files.

${DATA_ONLY_RULE}

- taught: what the lesson covered and the method it used, in two to four plain sentences. Use the teacher's own terms and notation.
- skills: the separate things a student should be able to do after it, most important first. At most six.
- example_types: the kinds of worked example and exercise it shows (for example "graph a two-variable inequality given in slope-intercept form and shade the solution side"). Describe the kind, not the specific numbers. At most eight.
- vocabulary: terms the lesson introduces or relies on. At most ten.
Record only what the files and the teacher's words show. If a file cannot be read, leave out what it might have said.`,
};

/** The stored copies an outline was read from: when these change, the lesson is read again. */
export const outlineFiles = (files: ClassworkFileRow[]): string[] => files.map((f) => `${f.id}@${f.fetched_at}`).sort();

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export async function outlinesFor(ids: string[]): Promise<Map<string, LessonOutlineRow>> {
  if (!ids.length) return new Map();
  const rows = must(await db().from("lesson_outlines").select("*").in("classwork_id", ids), "outlines") as LessonOutlineRow[];
  return new Map(rows.map((r) => [r.classwork_id, r]));
}

async function makeOutline(row: ClassworkRow, files: ClassworkFileRow[], setId: string | null): Promise<void> {
  const { files: mine, own } = sourceFiles(row, files);
  let outline: LessonOutline;
  let model: string | null = null;
  if (mine.length) {
    const review: ReviewFile[] = mine.map((file) => ({ file, item: row }));
    const { blocks, sent } = await attachmentBlocks(review);
    if (sent.length) {
      outline = await callStructured({
        setId,
        purpose: "lesson-outline",
        tier: "tutor",
        promptVersion: outlinePrompt.version,
        system: [{ type: "text", text: outlinePrompt.system, cache_control: { type: "ephemeral" } }],
        content: [...blocks, { type: "text", text: `Lesson: ${row.title}${row.topic ? `\nUnit: ${row.topic}` : ""}${lessonWords(row) ? `\nThe teacher wrote: ${lessonWords(row).slice(0, 1500)}` : ""}${own ? "\nThe files are the student's own copy of the work, as handed in. Record what the work asked and covered. What is written in answer is the student's and may be wrong: leave it out." : ""}` }],
        schema: OutlineSchema,
        effort: "low",
        maxTokens: 3000,
        timeoutMs: 90_000,
      });
      model = modelFor("tutor");
    } else outline = { taught: lessonWords(row) || row.title, skills: [], example_types: [], vocabulary: [] };
  } else outline = { taught: lessonWords(row) || row.title, skills: [], example_types: [], vocabulary: [] };
  await db().from("lesson_outlines").delete().eq("classwork_id", row.id);
  must(
    await db().from("lesson_outlines").insert({ classwork_id: row.id, outline, files: outlineFiles(mine), model, prompt_version: outlinePrompt.version }).select("classwork_id"),
    "store outline",
  );
}

/**
 * Make sure every lesson of a long review has an outline that matches its
 * files. Returns how many had to be made (so the caller knows time was spent).
 */
export async function ensureOutlines(set: Pick<QuestionSetRow, "id">, stop: () => boolean = () => false): Promise<{ made: number; left: number }> {
  const ids = await lessonIdsOf(set.id);
  if (ids.length <= FILES_DIRECT) return { made: 0, left: 0 };
  const { rows, files } = await loadLessons(ids);
  const have = await outlinesFor(ids);
  const todo = rows.filter((r) => {
    const o = have.get(r.id);
    return !o || !same(o.files, outlineFiles(sourceFiles(r, files).files));
  });
  let made = 0;
  for (let i = 0; i < todo.length; i += 4) {
    if (stop()) break;
    const batch = todo.slice(i, i + 4);
    const done = await Promise.allSettled(batch.map((r) => makeOutline(r, files, set.id)));
    const failed = done.find((d): d is PromiseRejectedResult => d.status === "rejected");
    made += done.filter((d) => d.status === "fulfilled").length;
    if (failed) throw failed.reason;
  }
  return { made, left: todo.length - made };
}

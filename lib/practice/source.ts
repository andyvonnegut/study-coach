import type Anthropic from "@anthropic-ai/sdk";
import { attachmentBlocks, describeFiles, type ReviewFile } from "@/lib/classroom/review";
import { dayOf } from "@/lib/classroom/view";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkRow, CurriculumNoteRow, QuestionSetRow } from "@/lib/types";
import { FILES_DIRECT, lessonIdsOf, lessonWords, loadLessons, sourceFiles, splitParts } from "./lessons";
import { outlinesFor } from "./outline";

/** Twenty image and document blocks is where the API's stricter size rule starts. */
const MAX_FILES = 20;
const MAX_BYTES = 24_000_000;

export type PartSource = { target: string; blocks: Anthropic.ContentBlockParam[]; attached: number };

/** Said after the label of a file that is the student's own copy, not the teacher's. */
export const OWN_COPY = "This is the student's own copy of the work, as handed in. It shows what the class was asked; what is written in answer is the student's and may be wrong.";

const line = (l: ClassworkRow) => `${l.title}${l.topic ? ` (unit: ${l.topic})` : ""}, taught ${dayOf(l)}`;

type Note = Pick<CurriculumNoteRow, "classwork_id" | "chapter" | "section" | "summary" | "activity">;
/** Where the Curriculum page files a post and what it says the class did. */
const heading = (n: Note | undefined) => (n && n.activity !== "notice" ? `In the curriculum: ${n.chapter ? `${n.chapter} \u203a ` : ""}${n.section}${n.summary ? `. What the class did: ${n.summary}` : ""}` : "");

async function notesFor(ids: string[]): Promise<Map<string, Note>> {
  const rows = must(await db().from("curriculum_notes").select("classwork_id, chapter, section, summary, activity").in("classwork_id", ids), "curriculum notes") as Note[];
  return new Map(rows.map((n) => [n.classwork_id, n]));
}

async function gradeWords(): Promise<string> {
  const students = must(await db().from("profiles").select("grade_level").eq("role", "student").limit(1), "student") as { grade_level?: number | null }[];
  const grade = students[0]?.grade_level;
  return grade ? `grade ${grade}` : "middle school (the grade is not on record)";
}

/** What the writer is told, and shown, for one part of a set made from lessons. */
export async function partSource(set: Pick<QuestionSetRow, "id" | "build">, part: number): Promise<PartSource> {
  return sourceFor(await lessonIdsOf(set.id), set.build ?? null, part);
}

/** The same for a choice of lessons that has no set yet. */
export async function sourceFor(lessonIds: string[], build: QuestionSetRow["build"], part: number): Promise<PartSource> {
  const { rows, files } = await loadLessons(lessonIds);
  if (!rows.length) throw new Error("This set has no lessons to write from.");
  const size = build?.size ?? 10;
  const parts = build?.parts ?? 1;
  const teach = build?.teach === true;
  const notes = await notesFor(rows.map((r) => r.id));
  const grade = teach ? await gradeWords() : "";
  const these = rows.length === 1 ? "this lesson" : `these ${rows.length} lessons`;

  if (rows.length <= FILES_DIRECT) {
    const review: ReviewFile[] = [];
    const own = new Set<string>();
    let bytes = 0;
    for (const row of rows) {
      const source = sourceFiles(row, files);
      for (const file of source.files) {
        if (review.length >= MAX_FILES || bytes + (file.bytes ?? 0) > MAX_BYTES) break;
        bytes += file.bytes ?? 0;
        review.push({ file, item: row });
        if (source.own) own.add(file.id);
      }
    }
    const labels = describeFiles(review).map((l, i) => (own.has(review[i].file.id) ? `${l}. ${OWN_COPY}` : l));
    const { blocks, sent, unreadable } = await attachmentBlocks(review, own.size ? { labels } : {});
    const about = rows
      .map((l, i) => [`Lesson ${i + 1}: ${line(l)}`, heading(notes.get(l.id)), lessonWords(l) ? `The teacher wrote: ${lessonWords(l).slice(0, 1500)}` : ""].filter(Boolean).join("\n"))
      .join("\n\n");
    const could = unreadable.length ? ` ${unreadable.length} file(s) could not be opened.` : "";
    if (teach) {
      return {
        blocks,
        attached: sent.length,
        target: `Practice that teaches, assigned by a parent, on ${these}, for a student in ${grade}. Follow "Practice that teaches" in your rules. ${sent.length ? "The work that goes with it is attached above (the teacher's files, or the student's own copy of a worksheet): use all it shows about what was taught and asked." : "No file goes with it: write from the curriculum headings, the teacher's words and what a class in this grade studies under those headings."}${could}

${about}

Write about ${size} main questions that teach and then practise what ${these} covered${rows.length > 1 ? ", spread across the lessons in the order they were taught" : ""}.`,
      };
    }
    return {
      blocks,
      attached: sent.length,
      target: `Practice for ${these}. ${sent.length ? "The teacher's own files for it are attached above (board notes, guided notes, slides): they are what was taught." : "No file could be read, so work from the title, the teacher's words and the class profile."}${could}

${about}

Write about ${size} main questions that practise what ${rows.length === 1 ? "this lesson" : "these lessons"} taught, in the notation and at the level the files show${rows.length > 1 ? ", spread across the lessons" : ""}.`,
    };
  }

  const outlines = await outlinesFor(rows.map((r) => r.id));
  const mine = new Set(splitParts(rows, parts)[part]?.map((r) => r.id) ?? []);
  const each = Math.round(size / parts);
  const list = rows
    .map((l) => {
      const o = outlines.get(l.id)?.outline;
      const head = `${mine.has(l.id) ? "[YOURS] " : "[other part] "}${line(l)}`;
      if (!mine.has(l.id)) return head;
      const filed = heading(notes.get(l.id));
      const where = filed ? `  ${filed}` : "";
      if (!o) return [head, where, `  ${lessonWords(l).slice(0, 600) || (filed ? "" : "(no outline; work from the title and the class profile)")}`].filter((x) => x.trim()).join("\n");
      return [
        head,
        where,
        `  Taught: ${o.taught}`,
        o.skills.length ? `  Skills: ${o.skills.map((s) => `${s.name} (${s.what})`).join("; ")}` : "",
        o.example_types.length ? `  Kinds of example: ${o.example_types.join("; ")}` : "",
        o.vocabulary.length ? `  Vocabulary: ${o.vocabulary.join(", ")}` : "",
      ].filter(Boolean).join("\n");
    })
    .join("\n");
  const written = parts > 1 ? ` It is written in ${parts} parts at the same time; you are writing part ${part + 1}.` : "";
  if (teach) {
    return {
      blocks: [],
      attached: 0,
      target: `Practice that teaches, assigned by a parent, on ${rows.length} lessons from this class, for a student in ${grade}. Follow "Practice that teaches" in your rules.${written} Write questions only on the lessons marked [YOURS]. The others are listed so you know what the rest covers. Each lesson has its curriculum heading and, where its files were read, what they taught: where a lesson has little, write from its heading and what a class in this grade studies under it.

<lessons>
${list}
</lessons>

Write about ${each} main questions. Cover every one of your lessons, in proportion to how much each taught, taking them in the order they were taught so each builds on the last, and end with a few questions that need two of your lessons together. At most three spares in all.`,
    };
  }
  return {
    blocks: [],
    attached: 0,
    target: `A cumulative review, in the style of a midterm or final, of ${rows.length} lessons from this class.${written} Write questions only on the lessons marked [YOURS]. The others are listed so you know what the rest of the review covers.

<lessons>
${list}
</lessons>

Write about ${each} main questions. Cover every one of your lessons, in proportion to how much each taught, and mix them: do not group the questions lesson by lesson. Include a few questions that need two of your lessons together, as an exam would. At most three spares in all.`,
  };
}

import type Anthropic from "@anthropic-ai/sdk";
import { attachmentBlocks, type ReviewFile } from "@/lib/classroom/review";
import { dayOf } from "@/lib/classroom/view";
import type { ClassworkRow, QuestionSetRow } from "@/lib/types";
import { FILES_DIRECT, lessonFiles, lessonIdsOf, lessonWords, loadLessons, splitParts } from "./lessons";
import { outlinesFor } from "./outline";

/** Twenty image and document blocks is where the API's stricter size rule starts. */
const MAX_FILES = 20;
const MAX_BYTES = 24_000_000;

export type PartSource = { target: string; blocks: Anthropic.ContentBlockParam[]; attached: number };

const line = (l: ClassworkRow) => `${l.title}${l.topic ? ` (unit: ${l.topic})` : ""}, taught ${dayOf(l)}`;

/** What the writer is told, and shown, for one part of a set made from lessons. */
export async function partSource(set: Pick<QuestionSetRow, "id" | "build">, part: number): Promise<PartSource> {
  const { rows, files } = await loadLessons(await lessonIdsOf(set.id));
  if (!rows.length) throw new Error("This set has no lessons to write from.");
  const size = set.build?.size ?? 10;
  const parts = set.build?.parts ?? 1;

  if (rows.length <= FILES_DIRECT) {
    const review: ReviewFile[] = [];
    let bytes = 0;
    for (const row of rows) {
      for (const file of lessonFiles(row, files)) {
        if (review.length >= MAX_FILES || bytes + (file.bytes ?? 0) > MAX_BYTES) break;
        bytes += file.bytes ?? 0;
        review.push({ file, item: row });
      }
    }
    const { blocks, sent, unreadable } = await attachmentBlocks(review);
    const about = rows
      .map((l, i) => `Lesson ${i + 1}: ${line(l)}${lessonWords(l) ? `\nThe teacher wrote: ${lessonWords(l).slice(0, 1500)}` : ""}`)
      .join("\n\n");
    return {
      blocks,
      attached: sent.length,
      target: `Practice for ${rows.length === 1 ? "this lesson" : `these ${rows.length} lessons`}. ${sent.length ? "The teacher's own files for it are attached above (board notes, guided notes, slides): they are what was taught." : "No file could be read, so work from the title, the teacher's words and the class profile."}${unreadable.length ? ` ${unreadable.length} file(s) could not be opened.` : ""}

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
      if (!o) return `${head}\n  ${lessonWords(l).slice(0, 600) || "(no outline; work from the title and the class profile)"}`;
      return [
        head,
        `  Taught: ${o.taught}`,
        o.skills.length ? `  Skills: ${o.skills.map((s) => `${s.name} (${s.what})`).join("; ")}` : "",
        o.example_types.length ? `  Kinds of example: ${o.example_types.join("; ")}` : "",
        o.vocabulary.length ? `  Vocabulary: ${o.vocabulary.join(", ")}` : "",
      ].filter(Boolean).join("\n");
    })
    .join("\n");
  return {
    blocks: [],
    attached: 0,
    target: `A cumulative review, in the style of a midterm or final, of ${rows.length} lessons from this class.${parts > 1 ? ` It is written in ${parts} parts at the same time; you are writing part ${part + 1}.` : ""} Write questions only on the lessons marked [YOURS]. The others are listed so you know what the rest of the review covers.

<lessons>
${list}
</lessons>

Write about ${each} main questions. Cover every one of your lessons, in proportion to how much each taught, and mix them: do not group the questions lesson by lesson. Include a few questions that need two of your lessons together, as an exam would. At most three spares in all.`,
  };
}

import { DATA_ONLY_RULE } from "./shared";

/** Is a class that turned up under a new name one we already know? */
export const classMatchPrompt = {
  id: "class-match",
  version: "class-match-v1",
  system: `A homework helper keeps a list of a student's school classes. The school's records sometimes show the same class under a different name (a period or block prefix, a school year, the teacher's name instead of the subject). Decide whether a newly seen class name is one of the known classes.

${DATA_ONLY_RULE}

Answer with the number of the known class only when you are confident it is the same class: the subject matches, or the teacher matches and nothing contradicts it. Two different subjects are never the same class, even with the same teacher. If you are not confident, answer null: a new class will be created and a parent can merge it later, which is better than mixing two classes together.`,
  build(input: { name: string; teacher: string | null; known: { name: string; teacher: string | null; aliases: string[] }[] }) {
    return `Known classes:
${input.known.map((k, i) => `${i + 1}. ${k.name}${k.aliases.length ? ` (also seen as: ${k.aliases.join("; ")})` : ""}${k.teacher ? `, teacher: ${k.teacher}` : ""}`).join("\n")}

<import>
New class name: ${input.name}
Teacher: ${input.teacher ?? "(not given)"}
</import>`;
  },
};

/** Compare what arrived today for one class with what is already recorded. */
export const changesPrompt = {
  id: "changes",
  version: "changes-v2",
  system: `You compare today's school information for one class with what a homework helper already has on record, so that nothing is added twice.

${DATA_ONLY_RULE}

You get: the homework already recorded for the class (numbered), candidate items found today (lettered), and sometimes the class's other information (announcements, materials, syllabus, course notes) from the previous day and from today.

For each candidate decide:
- same_as: the number of the recorded item it is the same piece of work as, when it is the same assignment reworded, renamed, re-dated or re-posted. A candidate that is a shorter or vaguer mention of a recorded item (for example a line in a course summary or weekly agenda that refers to it) is the same work. Otherwise null, meaning it is new work. Two different chapters, lessons, worksheets or parts are different work even if the titles look alike. When unsure, answer null.

Then decide context_changed: true only if today's other information tells you something new about what the class is studying or will be assessed on (a new unit or topic, a new quiz or test, new material). Rewording, timestamps, "nothing new" notes, status bookkeeping and coverage notes are not a change. If no other information was supplied, answer false.

summary: one plain sentence, at most 20 words, saying what is new for this class today, or "No change." Use only what the material says.`,
  build(input: {
    className: string;
    existing: { title: string; due_date: string | null; status: string }[];
    candidates: { title: string; due_date: string | null; description: string }[];
    previousText: string | null;
    todayText: string | null;
  }) {
    const letter = (i: number) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : "");
    return `Class: ${input.className}

Recorded homework:
${input.existing.length ? input.existing.map((e, i) => `${i + 1}. ${e.title}${e.due_date ? ` (due ${e.due_date})` : ""} [${e.status}]`).join("\n") : "(none)"}

<import>
Candidates found today:
${input.candidates.length ? input.candidates.map((c, i) => `${letter(i)}. ${c.title}${c.due_date ? ` (due ${c.due_date})` : ""}${c.description ? `\n   ${c.description.slice(0, 300).replace(/\n/g, " ")}` : ""}`).join("\n") : "(none)"}
${input.previousText !== null || input.todayText !== null ? `
Other class information, previous day:
${input.previousText?.slice(0, 6000) || "(none)"}

Other class information, today:
${input.todayText?.slice(0, 6000) || "(none)"}` : ""}
</import>

Return one entry per candidate, in the same order.`;
  },
};

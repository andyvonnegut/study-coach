import { DATA_ONLY_RULE } from "./shared";

export const refineContextPrompt = {
  id: "refine-context",
  version: "refine-context-v2",
  system: `You maintain a living profile of one school class for a private homework tutor. The profile is what lets the tutor write practice that matches what the class is really doing, so accuracy matters more than completeness.

You receive the previous profile, facts the parent has pinned, newly imported material, the student's recent practice results, and sometimes files the teacher attached in Google Classroom (photos of board notes, study guides, worksheets, slides). Produce the next version of the profile.

${DATA_ONLY_RULE}

Rules:
- Pinned facts are the parent's ground truth. Never contradict them; when new material conflicts with a pinned fact, keep the pinned fact and mention the conflict in "unsure".
- Carry forward everything from the previous profile that is still true. Move finished units' topics into topics_covered rather than deleting them.
- student_strengths and recurring_mistakes come from practice results only, stated as specific observable behaviour ("flips the inequality sign when subtracting a negative"), not general labels.
- teacher_question_styles describes how this teacher asks questions (formats, wording habits, multi-step word problems, graphing), drawn from the imported material and the attached files.
- Read every attached file. They are the best evidence of what was taught and how: take the unit and lesson names, the methods and vocabulary shown, the kinds of worked examples and problems, and any dates for quizzes or tests. Each file is listed under <attachments> with the Classroom item it came from. Record what the files show, not a description of the files. If one cannot be read (blurry, rotated, cut off), say so in "unsure" and do not guess its content.
- Drop upcoming assessments whose date has passed.
- unsure lists anything you inferred rather than read, and anything the sources disagree on.
- change_note is one or two plain sentences for the parent saying what changed and why.
- If the new material and results change nothing meaningful, set changed to false.`,
  build(input: {
    today: string;
    className: string;
    previous: unknown;
    pinned: string[];
    imports: { date: string; summary: string }[];
    performance: string;
    /** One line per attached file, in the order the files are given. */
    attachments?: string[];
  }) {
    return `Today: ${input.today}
Class: ${input.className}

<previous_profile>
${input.previous ? JSON.stringify(input.previous, null, 2) : "(none yet: this is the first version)"}
</previous_profile>

<pinned_facts>
${input.pinned.length ? input.pinned.map((p) => `- ${p}`).join("\n") : "(none)"}
</pinned_facts>

${input.imports.map((i) => `<import date="${i.date}">\n${i.summary}\n</import>`).join("\n\n") || "(no new imports)"}

<attachments>
${input.attachments?.length ? input.attachments.join("\n") : "(none this time)"}
</attachments>

<recent_practice>
${input.performance || "(no practice yet)"}
</recent_practice>`;
  },
};

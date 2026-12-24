import { DATA_ONLY_RULE } from "./shared";

export const refineContextPrompt = {
  id: "refine-context",
  version: "refine-context-v1",
  system: `You maintain a living profile of one school class for a private homework tutor. The profile is what lets the tutor write practice that matches what the class is really doing, so accuracy matters more than completeness.

You receive the previous profile, facts the parent has pinned, newly imported material, and the student's recent practice results. Produce the next version of the profile.

${DATA_ONLY_RULE}

Rules:
- Pinned facts are the parent's ground truth. Never contradict them; when new material conflicts with a pinned fact, keep the pinned fact and mention the conflict in "unsure".
- Carry forward everything from the previous profile that is still true. Move finished units' topics into topics_covered rather than deleting them.
- student_strengths and recurring_mistakes come from practice results only, stated as specific observable behaviour ("flips the inequality sign when subtracting a negative"), not general labels.
- teacher_question_styles describes how this teacher asks questions (formats, wording habits, multi-step word problems, graphing), drawn from the imported material.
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

<recent_practice>
${input.performance || "(no practice yet)"}
</recent_practice>`;
  },
};

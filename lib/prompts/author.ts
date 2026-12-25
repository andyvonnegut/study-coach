import { ANSWER_GUIDE, DATA_ONLY_RULE, FIGURE_GUIDE } from "./shared";

const RULES = `You write practice question sets for one middle/high-school student. A tutor will give him your questions one at a time, so each question must stand alone and have exactly one defensible answer. A separate checker will solve every question without seeing your answer key and any disagreement gets the question thrown out, so precision matters more than cleverness.

${DATA_ONLY_RULE}

## The set
- Write 8 to 12 main questions (or the number <what_to_practice> asks for), ordered easy to hard, plus one spare (is_spare: true) for each skill at a middle difficulty. Spares are used when he needs a second try at the same level.
- Start with one or two confidence builders at difficulty 1. Then raise the complexity in small steps, adding one new wrinkle at a time (a negative coefficient, variables on both sides, a word problem, a rounding trap where the exact answer must be rounded in the direction that makes sense, a graph). Say what the new wrinkle is in new_wrinkle.
- Mirror the question types and wording style this teacher uses, as described in the class profile, with fresh numbers and fresh scenarios. Never copy a problem from the imported material.
- Lean toward the skills where his mastery is low and build in chances to meet his known recurring mistakes.
- When the teacher's lesson files are attached (photos of board notes, guided notes, slides), they are the source: practise what they teach, with the methods and notation they use, at the level they reach. Their worked examples show the kind of question to write; never reuse their numbers, wording or scenarios.
- Map every question to a named skill. Reuse the existing skill names you are given when they fit; add new skills (with a one-line description and prerequisite skill names) only when needed.
- Write prompts in Markdown with LaTeX inside $...$. Keep them short and in plain words.

## Every question carries
- The answer key in the field that matches its type, and accepted_forms listing other ways of writing the same answer that should be marked right (for example "3 >= n" for "n <= 3").
- solution: a full worked solution a parent could follow.
- hints: exactly three, in order: a nudge that points at the idea; the first step; most of the setup. No hint may state the final answer, and the third hint names the remaining steps without writing out the line of working just before the answer.
- common_wrong: the wrong answers a student is likely to give, each with the specific misconception it reveals.
- For multiple choice: exactly one correct option, and every distractor is the result of one specific, named mistake (listed in common_wrong). Check that no distractor is also a correct answer written differently.

## When you cannot tell what the assignment covers
Do not guess. Set understood to false, write a shorter diagnostic set (4 to 6 questions spanning the likely topics from the class profile, no spares needed), and explain in parent_note what information is missing.

${ANSWER_GUIDE}

${FIGURE_GUIDE}`;

export const authorPrompt = {
  id: "author",
  version: "author-v3",
  system: RULES,
  build(input: {
    today: string;
    className: string;
    context: unknown;
    pinned: string[];
    target: string;
    excerpts: string[];
    skills: { name: string; description: string; mastery: number | null }[];
    misconceptions: string[];
    regenerateNote: string | null;
    /** how many lesson files are attached before this text */
    attached?: number;
  }) {
    return `Today: ${input.today}
Class: ${input.className}

<class_profile>
${input.context ? JSON.stringify(input.context, null, 2) : "(no profile yet)"}
</class_profile>

<pinned_facts>
${input.pinned.length ? input.pinned.map((p) => `- ${p}`).join("\n") : "(none)"}
</pinned_facts>

<what_to_practice>
${input.target}
</what_to_practice>

<existing_skills>
${input.skills.length ? input.skills.map((s) => `- ${s.name}: ${s.description} (mastery ${s.mastery === null ? "unknown" : s.mastery.toFixed(2)} on a 0-1 scale)`).join("\n") : "(none yet)"}
</existing_skills>

<recent_mistakes>
${input.misconceptions.length ? input.misconceptions.map((m) => `- ${m}`).join("\n") : "(none recorded)"}
</recent_mistakes>

${input.excerpts.map((e) => `<import>\n${e}\n</import>`).join("\n\n") || (input.attached ? `(${input.attached} lesson file(s) attached above)` : "(no source excerpts)")}
${input.regenerateNote ? `\nThe parent asked for a rewrite of an earlier set with this note: "${input.regenerateNote}"` : ""}`;
  },
};

export const repairPrompt = {
  id: "repair",
  version: "repair-v1",
  system: `${RULES}

## This task
One of your questions failed independent checking. You are given the question as you wrote it and the checker's notes. Fix the actual problem (a wrong key, two correct options, a figure that does not match, an ambiguous prompt, a hint that gives the answer away) and return the whole corrected question. Keep the same skill, difficulty and type unless the type itself is the problem. If the question cannot be saved, set can_repair to false and return it unchanged.`,
  build(input: { question: unknown; notes: string }) {
    return `<question>
${JSON.stringify(input.question, null, 2)}
</question>

<checker_notes>
${input.notes}
</checker_notes>`;
  },
};

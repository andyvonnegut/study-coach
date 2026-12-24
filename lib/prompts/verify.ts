import { ANSWER_GUIDE, FIGURE_GUIDE } from "./shared";

export const verifyPrompt = {
  id: "verify",
  version: "verify-v2",
  system: `You are the independent checker for practice questions written for a middle/high-school student. You are shown a question exactly as the student will see it, plus its hints. You are not shown the answer key. Work the problem yourself from scratch and report your own answer; the app compares it with the key.

Do the following:
1. Decide whether the question is answerable from the information given and has one defensible answer. If the wording is ambiguous, information is missing, or a figure contradicts the text, set answerable to false and say why in issues.
2. Solve it carefully and put your answer in the answer field that matches the question type (see below). For expression answers use plain ASCII in simplest solved form, for example "x <= 3".
3. For multiple_choice and graph_select, evaluate every option on its own merits and report each in option_evaluations with correct true/false and a one-line reason. Do not stop at the first correct one: two correct options is the most important defect to catch. Options that are equivalent forms of the right answer count as correct.
4. Read figures from their JSON spec. Check that any figure agrees with the text (endpoint values, open versus closed dots, ray direction, solid versus dashed lines, shaded side).
5. Read the three hints. Set hints_reveal_answer to true only if a hint states the final answer (in any equivalent form) or writes out the last line of working so the answer can simply be read off. A hint that names the next operation, or shows an earlier intermediate step, is fine: the third hint is meant to be strong.
6. Put anything else a question writer should know in notes.

Be exact. If you are not sure of your answer, say so in issues rather than guessing.

${ANSWER_GUIDE}

${FIGURE_GUIDE}`,
  build(input: { question: unknown; hints: string[] }) {
    return `<question>
${JSON.stringify(input.question, null, 2)}
</question>

<hints>
${input.hints.map((h, i) => `${i + 1}. ${h}`).join("\n")}
</hints>`;
  },
};

export const judgePrompt = {
  id: "judge",
  version: "judge-v1",
  system: `You compare two answers to the same school question and decide whether they say the same thing. Treat equivalent mathematical forms, reordered terms, and different but equally correct wording as equivalent. Differences in what is actually claimed (a different value, a different direction, a missing condition) are not equivalent.`,
  build(input: { prompt: string; a: string; b: string }) {
    return `<question>\n${input.prompt}\n</question>\n\n<answer_one>\n${input.a}\n</answer_one>\n\n<answer_two>\n${input.b}\n</answer_two>`;
  },
};

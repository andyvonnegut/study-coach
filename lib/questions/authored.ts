import { undrawable } from "@/lib/figures/draw";
import { figureProblems, type FigureSpec } from "@/lib/figures/spec";
import type { AnswerKey } from "@/lib/grading/compare";
import { toAnswerKey, type AuthoredQuestion } from "@/lib/schemas";
import type { QuestionOption, QuestionRow, QuestionSecretsRow } from "@/lib/types";

export type QuestionDraft = {
  question: Pick<QuestionRow, "difficulty" | "type" | "prompt" | "options" | "figure" | "draw_base" | "is_spare">;
  secrets: Omit<QuestionSecretsRow, "question_id" | "verifier_notes">;
  skill: string;
};

/** Shape-check a model-written question and split it into the public row and the secret row. */
export function draftFromAuthored(q: AuthoredQuestion): { draft: QuestionDraft | null; problems: string[] } {
  const problems: string[] = [];
  if (!q.prompt.trim()) problems.push("empty prompt");
  const figures: (FigureSpec | null)[] = [q.figure, q.draw_base, q.answer.graph, ...(q.options ?? []).map((o) => o.figure)];
  for (const f of figures) if (f) problems.push(...figureProblems(f));

  const isChoice = q.type === "multiple_choice" || q.type === "graph_select";
  if (isChoice) {
    const ids = (q.options ?? []).map((o) => o.id);
    if (ids.length < 3) problems.push("choice question needs at least three options");
    if (new Set(ids).size !== ids.length) problems.push("duplicate option ids");
    if (q.type === "graph_select" && (q.options ?? []).some((o) => !o.figure)) problems.push("every graph_select option needs a figure");
    if (q.answer.choice_id && !ids.includes(q.answer.choice_id)) problems.push("keyed option is not in the options");
  }
  if (q.type === "graph_draw") {
    if (!q.draw_base || q.draw_base.kind === "table") problems.push("graph_draw needs a number line or plane as draw_base");
    else if (q.answer.graph && q.answer.graph.kind !== q.draw_base.kind) problems.push("answer graph kind differs from draw_base");
    else if (q.answer.graph) problems.push(...undrawable(q.answer.graph));
  }
  if (q.hints.length < 3) problems.push("needs three hints");

  const key: AnswerKey | null = toAnswerKey(q.type, q.answer, q.draw_base);
  if (!key) problems.push(`no usable answer key for type ${q.type}`);
  if (problems.length || !key) return { draft: null, problems };

  const options: QuestionOption[] | null = isChoice ? (q.options ?? []).map((o) => ({ id: o.id, text: o.text, figure: o.figure })) : null;
  const optionRepresents: Record<string, string> = {};
  for (const o of q.options ?? []) if (o.represents) optionRepresents[o.id] = o.represents;

  return {
    problems,
    draft: {
      skill: q.skill.trim() || "General",
      question: {
        difficulty: Math.min(5, Math.max(1, Math.round(q.difficulty))),
        type: q.type,
        prompt: q.prompt,
        options,
        figure: q.figure,
        draw_base: q.type === "graph_draw" || q.type === "table" ? q.draw_base : null,
        is_spare: q.is_spare,
      },
      secrets: {
        answer_key: key,
        accepted_forms: q.accepted_forms,
        solution: q.solution,
        hints: q.hints.slice(0, 3),
        common_wrong: q.common_wrong,
        figure_represents: q.figure_represents,
        option_represents: Object.keys(optionRepresents).length ? optionRepresents : null,
      },
    },
  };
}

/** Rebuild the author-format question (for the repair prompt and the parent's edit form). */
export function authoredFromRows(
  q: Pick<QuestionRow, "difficulty" | "type" | "prompt" | "options" | "figure" | "draw_base" | "is_spare">,
  s: Omit<QuestionSecretsRow, "question_id" | "verifier_notes">,
  skill: string,
): AuthoredQuestion {
  const k = s.answer_key;
  return {
    skill,
    difficulty: q.difficulty,
    type: q.type,
    prompt: q.prompt,
    options: q.options ? q.options.map((o) => ({ ...o, represents: s.option_represents?.[o.id] ?? null })) : null,
    figure: q.figure,
    figure_represents: s.figure_represents,
    draw_base: q.draw_base,
    answer: {
      choice_id: k.kind === "choice" ? k.option_id : null,
      numeric: k.kind === "numeric" ? k.value : null,
      numeric_tolerance: k.kind === "numeric" ? k.tolerance : null,
      expression: k.kind === "expression" ? k.expr : null,
      text: k.kind === "text" ? k.text : null,
      table:
        k.kind === "table" && q.draw_base?.kind === "table"
          ? k.cells.map((row, r) => row.map((c, i) => (c !== "" ? c : (q.draw_base as { rows: string[][] }).rows[r]?.[i] ?? "")))
          : null,
      graph: k.kind === "graph" ? k.figure : null,
    },
    accepted_forms: s.accepted_forms,
    solution: s.solution,
    hints: s.hints,
    common_wrong: s.common_wrong,
    is_spare: q.is_spare,
    new_wrinkle: "",
  };
}

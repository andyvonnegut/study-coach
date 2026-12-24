import type { AuthoredQuestion, VerifierOutput } from "@/lib/schemas";

export const noAnswer = { choice_id: null, numeric: null, numeric_tolerance: null, expression: null, text: null, table: null, graph: null };

export function authored(over: Partial<AuthoredQuestion> = {}): AuthoredQuestion {
  return {
    skill: "Solve two-step inequalities",
    difficulty: 2,
    type: "expression",
    prompt: "Solve $2x + 1 \\le 7$.",
    options: null,
    figure: null,
    figure_represents: null,
    draw_base: null,
    answer: { ...noAnswer, expression: "x <= 3" },
    accepted_forms: ["3 >= x"],
    solution: "Subtract 1 from both sides, then divide both sides by 2.",
    hints: ["What is being done to x?", "Undo the + 1 first by subtracting 1 from both sides.", "You should now have 2x on the left; divide both sides by the coefficient."],
    common_wrong: [{ answer: "x < 3", misconception: "dropped the 'or equal to'" }],
    is_spare: false,
    new_wrinkle: "",
    ...over,
  };
}

export function verifierSays(over: Partial<VerifierOutput> = {}): VerifierOutput {
  return { answerable: true, issues: [], answer: { ...noAnswer }, option_evaluations: [], hints_reveal_answer: false, notes: "", ...over };
}

export const mustImpl = <T,>(r: { data: T | null; error: { message: string } | null }, what = "query") => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};

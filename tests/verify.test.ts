import { beforeEach, describe, expect, it, vi } from "vitest";
import { authored, noAnswer, verifierSays } from "./helpers/mocks";

const callStructured = vi.fn();
vi.mock("@/lib/llm", () => ({ callStructured: (...a: unknown[]) => callStructured(...a), modelFor: () => "mock" }));

import { draftFromAuthored } from "@/lib/questions/authored";
import { checkQuestion, compareWithVerifier, staticChecks } from "@/lib/questions/verify";
import type { NumberLineSpec } from "@/lib/figures/spec";

const draft = (q = authored()) => {
  const { draft, problems } = draftFromAuthored(q);
  if (!draft) throw new Error(problems.join("; "));
  return draft;
};
const nl = (over: Partial<NumberLineSpec>): NumberLineSpec => ({ kind: "number_line", min: -5, max: 5, tick_step: 1, points: [], rays: [], segments: [], ...over });
const mc = (texts: string[], keyed: string) =>
  authored({ type: "multiple_choice", prompt: "Which is the solution of $2x + 1 \\le 7$?", options: texts.map((t, i) => ({ id: "ABCD"[i], text: t, figure: null, represents: null })), answer: { ...noAnswer, choice_id: keyed }, accepted_forms: [] });

beforeEach(() => callStructured.mockReset());

describe("verification: comparing the independent answer with the key", () => {
  it("passes when the verifier's answer is an equivalent form of the key", async () => {
    expect(await compareWithVerifier(draft(), verifierSays({ answer: { ...noAnswer, expression: "3 >= x" } }))).toEqual([]);
  });
  it("fails when the verifier's answer differs from the key", async () => {
    const notes = await compareWithVerifier(draft(), verifierSays({ answer: { ...noAnswer, expression: "x < 3" } }));
    expect(notes[0]).toContain("does not match the key");
  });
  it("fails an unanswerable question and a hint that reveals the answer", async () => {
    const notes = await compareWithVerifier(draft(), verifierSays({ answerable: false, issues: ["missing the price"], hints_reveal_answer: true, answer: { ...noAnswer, expression: "x <= 3" } }));
    expect(notes).toHaveLength(2);
  });
  it("compares numbers with the key's tolerance", async () => {
    const d = draft(authored({ type: "numeric", answer: { ...noAnswer, numeric: 14, numeric_tolerance: null }, accepted_forms: [] }));
    expect(await compareWithVerifier(d, verifierSays({ answer: { ...noAnswer, numeric: 14 } }))).toEqual([]);
    expect((await compareWithVerifier(d, verifierSays({ answer: { ...noAnswer, numeric: 13 } }))).length).toBe(1);
  });
  it("asks a model only for judgement cases (free text)", async () => {
    const d = draft(authored({ type: "short_answer", answer: { ...noAnswer, text: "Because dividing by a negative reverses the order." }, accepted_forms: [] }));
    callStructured.mockResolvedValueOnce({ equivalent: true, reason: "same idea" });
    expect(await compareWithVerifier(d, verifierSays({ answer: { ...noAnswer, text: "The sign flips when you divide by a negative number." } }))).toEqual([]);
    expect(callStructured.mock.calls[0][0].purpose).toBe("judge");
  });
  it("fails a verifier that returns no answer of the right type", async () => {
    expect((await compareWithVerifier(draft(), verifierSays()))[0]).toContain("could not produce an answer");
  });
});

describe("verification: multiple choice needs exactly one correct option", () => {
  const d = draft(mc(["x \\le 3", "x \\ge 3", "x \\le 4", "x < 3"], "A"));
  const evals = (correct: string[]) => ["A", "B", "C", "D"].map((id) => ({ id, correct: correct.includes(id), reason: "r" }));
  it("passes with exactly one", async () => {
    expect(await compareWithVerifier(d, verifierSays({ option_evaluations: evals(["A"]) }))).toEqual([]);
  });
  it("fails with two correct options", async () => {
    expect((await compareWithVerifier(d, verifierSays({ option_evaluations: evals(["A", "C"]) })))[0]).toContain("more than one correct");
  });
  it("catches two equivalent options in code, before any model call", () => {
    const twoRight = draft(mc(["$x \\le 3$", "$3 \\ge x$", "$x \\le 4$", "$x < 3$"], "A"));
    expect(staticChecks(twoRight).join(" ")).toContain("two correct answers");
  });
});

describe("verification: figures must agree with the answer", () => {
  it("rejects a closed dot on a strict inequality in a graph_draw key", () => {
    const base = nl({});
    const bad = draft(authored({
      type: "graph_draw", prompt: "Graph $x < 2$.", draw_base: base, figure_represents: "x < 2", accepted_forms: [],
      answer: { ...noAnswer, graph: nl({ rays: [{ from: 2, from_style: "closed", direction: "left" }] }) },
    }));
    expect(staticChecks(bad).join(" ")).toContain("open/closed dot");
    const good = draft(authored({
      type: "graph_draw", prompt: "Graph $x < 2$.", draw_base: base, figure_represents: "x < 2", accepted_forms: [],
      answer: { ...noAnswer, graph: nl({ rays: [{ from: 2, from_style: "open", direction: "left" }] }) },
    }));
    expect(staticChecks(good)).toEqual([]);
  });
  it("rejects a key that is not what the prompt figure shows", () => {
    const d = draft(authored({
      prompt: "Write the inequality shown.", figure: nl({ rays: [{ from: -1, from_style: "open", direction: "right" }] }),
      figure_represents: "x > -1", answer: { ...noAnswer, expression: "x >= -1" }, accepted_forms: [],
      hints: ["Look at the dot.", "Which way does the arrow go?", "Decide between the two symbols for that direction."],
    }));
    expect(staticChecks(d).join(" ")).toContain("is not what the figure shows");
  });
  it("rejects graph_select options whose graph is wrong or that duplicate the answer", () => {
    const opt = (id: string, from_style: "open" | "closed", direction: "left" | "right", represents: string) => ({ id, text: "", represents, figure: nl({ rays: [{ from: 1, from_style, direction }] }) });
    const base = { type: "graph_select" as const, prompt: "Which graph shows $x \\ge 1$?", answer: { ...noAnswer, choice_id: "A" }, accepted_forms: [] };
    const ok = draft(authored({ ...base, options: [opt("A", "closed", "right", "x >= 1"), opt("B", "open", "right", "x > 1"), opt("C", "closed", "left", "x <= 1")] }));
    expect(staticChecks(ok)).toEqual([]);
    const mismatch = draft(authored({ ...base, options: [opt("A", "open", "right", "x >= 1"), opt("B", "open", "left", "x < 1"), opt("C", "closed", "left", "x <= 1")] }));
    expect(staticChecks(mismatch).join(" ")).toContain("option A's graph does not show");
    const duplicate = draft(authored({ ...base, options: [opt("A", "closed", "right", "x >= 1"), opt("B", "closed", "right", "1 <= x"), opt("C", "closed", "left", "x <= 1")] }));
    expect(staticChecks(duplicate).join(" ")).toContain("two correct answers");
  });
});

describe("verification: hints and the verifier's blindness", () => {
  it("rejects a hint that states the final answer", () => {
    const d = draft(authored({ hints: ["Undo the + 1.", "Divide by 2.", "So you get x <= 3."] }));
    expect(staticChecks(d)).toEqual(["hint 3 states the final answer"]);
  });
  it("never shows the verifier the answer key, solution or mistake map", async () => {
    callStructured.mockResolvedValueOnce(verifierSays({ answer: { ...noAnswer, expression: "x <= 3" } }));
    const d = draft(authored({ solution: "SOLUTION_SENTINEL", common_wrong: [{ answer: "WRONG_SENTINEL", misconception: "m" }], accepted_forms: ["3 >= x"] }));
    const result = await checkQuestion(d);
    expect(result.ok).toBe(true);
    const sent = JSON.stringify(callStructured.mock.calls[0][0].content);
    expect(sent).not.toContain("SOLUTION_SENTINEL");
    expect(sent).not.toContain("WRONG_SENTINEL");
    expect(sent).not.toContain("x <= 3");
    expect(sent).not.toContain("3 >= x");
    expect(sent).not.toContain("answer_key");
  });
});

describe("authored question shape checks", () => {
  it("rejects questions that cannot be graded", () => {
    expect(draftFromAuthored(authored({ answer: { ...noAnswer } })).problems.join()).toContain("no usable answer key");
    expect(draftFromAuthored(authored({ hints: ["only one"] })).problems.join()).toContain("three hints");
    expect(draftFromAuthored(mc(["a", "b"], "A")).problems.join()).toContain("at least three options");
    expect(draftFromAuthored(mc(["a", "b", "c"], "D")).problems.join()).toContain("keyed option is not in the options");
  });
});

import { describe, expect, it } from "vitest";
import { gradeDeterministic, tableAlternatives, type AnswerKey } from "@/lib/grading/compare";
import { normalizeMath, parseNumber } from "@/lib/grading/normalize";
import { expressionsEquivalent, mathEquivalent, relationsEquivalent } from "@/lib/grading/relations";
import type { NumberLineSpec } from "@/lib/figures/spec";

describe("normalizeMath", () => {
  it("handles unicode and LaTeX", () => {
    expect(normalizeMath("$n \\le 3$")).toBe("n <= 3");
    expect(normalizeMath("x ≥ −2")).toBe("x >= -2");
    expect(normalizeMath("\\frac{3}{4}x")).toBe("((3)/(4))x");
    expect(normalizeMath("x =< 5")).toBe("x <= 5");
  });
  it("reads numbers the way students type them", () => {
    expect(parseNumber("$12.50")).toBe(12.5);
    expect(parseNumber("3/4")).toBe(0.75);
    expect(parseNumber("15 tickets")).toBe(15);
    expect(parseNumber("x = -2")).toBe(-2);
    expect(parseNumber("1,250")).toBe(1250);
    expect(parseNumber("1 1/2")).toBe(1.5);
    expect(parseNumber("x < 3")).toBeNull();
    expect(parseNumber("three")).toBeNull();
  });
});

describe("relation equivalence", () => {
  it("accepts equivalent forms", () => {
    expect(relationsEquivalent("n <= 3", "3 >= n")).toBe(true);
    expect(relationsEquivalent("x <= 3", "n ≤ 3")).toBe(true); // lone variable may be renamed
    expect(relationsEquivalent("x > -2", "-2 < x")).toBe(true);
    expect(relationsEquivalent("2x + 1 <= 7", "x <= 3")).toBe(true);
    expect(relationsEquivalent("-2x < 6", "x > -3")).toBe(true);
    expect(relationsEquivalent("x < 1/7", "7x < 1")).toBe(true);
  });
  it("distinguishes strict from inclusive", () => {
    expect(relationsEquivalent("x <= 3", "x < 3")).toBe(false);
    expect(relationsEquivalent("x >= -2.5", "x > -2.5")).toBe(false);
  });
  it("catches a flipped or shifted inequality", () => {
    expect(relationsEquivalent("x > -3", "x < -3")).toBe(false);
    expect(relationsEquivalent("x <= 3", "x <= 4")).toBe(false);
    expect(relationsEquivalent("x <= 3", "x <= 3.01")).toBe(false);
  });
  it("handles compound inequalities", () => {
    expect(relationsEquivalent("-2 < x <= 5", "x > -2 and x <= 5")).toBe(true);
    expect(relationsEquivalent("-2 < x <= 5", "5 >= x > -2")).toBe(true);
    expect(relationsEquivalent("x < -1 or x > 4", "x > 4 or x < -1")).toBe(true);
    expect(relationsEquivalent("x < -1 or x > 4", "-1 < x < 4")).toBe(false);
    expect(relationsEquivalent("-2 < x <= 5", "-2 <= x <= 5")).toBe(false);
  });
  it("handles absolute value", () => {
    expect(relationsEquivalent("|x - 2| < 3", "-1 < x < 5")).toBe(true);
    expect(relationsEquivalent("|x| >= 4", "x <= -4 or x >= 4")).toBe(true);
    expect(relationsEquivalent("|x - 2| < 3", "-1 <= x < 5")).toBe(false);
  });
  it("handles two-variable inequalities", () => {
    expect(relationsEquivalent("y > 2x + 1", "y - 2x > 1")).toBe(true);
    expect(relationsEquivalent("y > 2x + 1", "y >= 2x + 1")).toBe(false);
    expect(relationsEquivalent("y > 2x + 1", "y < 2x + 1")).toBe(false);
    expect(relationsEquivalent("x < 2", "x <= 2")).toBe(false);
  });
  it("handles equations", () => {
    expect(relationsEquivalent("x = 5", "5 = x")).toBe(true);
    expect(relationsEquivalent("y = 2x + 1", "y - 2x = 1")).toBe(true);
    expect(relationsEquivalent("x = 5", "x = 6")).toBe(false);
    expect(relationsEquivalent("x = 5", "x <= 5")).toBe(false);
  });
  it("returns null when it cannot parse", () => {
    expect(relationsEquivalent("x <= 3", "x is at most three")).toBeNull();
  });
});

describe("expression equivalence", () => {
  it("compares by value", () => {
    expect(expressionsEquivalent("3x + 6", "3(x + 2)")).toBe(true);
    expect(expressionsEquivalent("3x + 6", "3x + 5")).toBe(false);
    expect(expressionsEquivalent("1/2", "0.5")).toBe(true);
    expect(mathEquivalent("x = 5", "5")).toBe(true);
    expect(mathEquivalent("x = 5", "6")).toBe(false);
  });
});

describe("gradeDeterministic", () => {
  it("grades multiple choice", () => {
    const key: AnswerKey = { kind: "choice", option_id: "B" };
    expect(gradeDeterministic(key, [], { choice_id: "B" }).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], { choice_id: "C" }).verdict).toBe("incorrect");
  });
  it("grades numbers with tolerance and accepted forms", () => {
    const key: AnswerKey = { kind: "numeric", value: 12.5, tolerance: null };
    expect(gradeDeterministic(key, [], { text: "$12.50" }).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], { text: "25/2" }).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], { text: "12" }).verdict).toBe("incorrect");
    expect(gradeDeterministic({ kind: "numeric", value: 7, tolerance: 0.5 }, [], { text: "7.4" }).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], { text: "about twelve" }).verdict).toBe("needs_model");
  });
  it("grades expressions by equivalence, not by string", () => {
    const key: AnswerKey = { kind: "expression", expr: "n <= 3" };
    expect(gradeDeterministic(key, [], { text: "3 ≥ n" }).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], { text: "n < 3" }).verdict).toBe("incorrect");
    expect(gradeDeterministic(key, [], { text: "n is at most 3" }).verdict).toBe("needs_model");
  });
  it("grades a drawn system: both lines and the solution point", () => {
    const base = { kind: "coordinate_plane" as const, x_min: -6, x_max: 6, y_min: -6, y_max: 6, grid_step: 1, x_label: null, y_label: null };
    const l1 = { slope: -2, intercept: 5, style: "solid" as const, shade: "none" as const, label: null };
    const l2 = { slope: 1, intercept: -1, style: "solid" as const, shade: "none" as const, label: null };
    const dot = (x: number, y: number) => ({ x, y, style: "closed" as const, label: null });
    const key: AnswerKey = { kind: "graph", figure: { ...base, lines: [l1, l2], points: [{ ...dot(2, 1), label: "solution" }] } };
    const drew = (lines: (typeof l1)[], points: ReturnType<typeof dot>[]) => gradeDeterministic(key, [], { graph: { ...base, lines, points } });
    expect(drew([l2, l1], [dot(2, 1)]).verdict).toBe("correct"); // in either order
    expect(drew([l1, l2], [])).toMatchObject({ verdict: "partial", detail: "lines right; no point plotted" });
    expect(drew([l1, l2], [dot(1, 2)])).toMatchObject({ verdict: "partial", detail: "lines right; plotted point in the wrong place" });
    expect(drew([l1], [dot(2, 1)])).toMatchObject({ verdict: "partial", detail: "1 of 2 lines right; 1 drawn where 2 are asked for; plotted point right" });
    expect(drew([{ ...l1, intercept: 4 }, { ...l2, slope: 2 }], []).verdict).toBe("incorrect");
    // a key with one line and no point: a point he plotted to help himself is not marked
    const single: AnswerKey = { kind: "graph", figure: { ...base, lines: [l1], points: [] } };
    expect(gradeDeterministic(single, [], { graph: { ...base, lines: [l1], points: [dot(0, 5)] } }).verdict).toBe("correct");
    expect(gradeDeterministic(single, [], { graph: { ...base, lines: [l1, l2], points: [] } })).toMatchObject({ verdict: "incorrect", detail: "wrong number of lines" });
    expect(gradeDeterministic(single, [], { graph: { ...base, lines: [{ ...l1, style: "dashed" }], points: [] } }).detail).toContain("solid/dashed wrong");
  });
  it("grades a drawn number line exactly, with useful partial feedback", () => {
    const base = { kind: "number_line" as const, min: -5, max: 5, tick_step: 1, points: [], segments: [] };
    const figure: NumberLineSpec = { ...base, rays: [{ from: 3, from_style: "closed", direction: "left" }] };
    const key: AnswerKey = { kind: "graph", figure };
    expect(gradeDeterministic(key, [], { graph: figure }).verdict).toBe("correct");
    const openDot = gradeDeterministic(key, [], { graph: { ...base, rays: [{ from: 3, from_style: "open", direction: "left" }] } });
    expect(openDot.verdict).toBe("partial");
    expect(openDot.detail).toContain("open/closed dot wrong");
    const wrongWay = gradeDeterministic(key, [], { graph: { ...base, rays: [{ from: 3, from_style: "closed", direction: "right" }] } });
    expect(wrongWay.detail).toContain("shading direction wrong");
    expect(gradeDeterministic(key, [], { graph: { ...base, rays: [{ from: 2, from_style: "closed", direction: "left" }] } }).verdict).toBe("incorrect");
  });
  it("grades tables cell by cell", () => {
    const key: AnswerKey = { kind: "table", cells: [["", "4"], ["", "7"]] };
    expect(gradeDeterministic(key, [], { table: [["1", "4"], ["2", "7.0"]] }).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], { table: [["1", "4"], ["2", "8"]] }).verdict).toBe("partial");
    expect(gradeDeterministic(key, [], { table: [["1", "5"], ["2", ""]] }).verdict).toBe("incorrect");
  });
  it("takes a word cell in any accepted form of the table", () => {
    const key: AnswerKey = { kind: "table", cells: [["", "Opens"], ["", "Closes"], ["", "Opens"]] };
    const fill = (...words: string[]) => ({ table: words.map((w) => ["", w]) });
    for (const form of ["Open; Close; Open", "Open, Close, Open", "Open / Close / Open"]) {
      expect(gradeDeterministic(key, [form], fill("open", "close", "open")).verdict, form).toBe("correct");
    }
    // forms mix freely from cell to cell; capitals, spacing and a closing full stop do not count
    expect(gradeDeterministic(key, ["Open; Close; Open", "Opened; Closed; Opened"], fill("OPENS", " closed. ", "open")).verdict).toBe("correct");
    expect(gradeDeterministic(key, [], fill("opens", "closes", "Opens")).verdict).toBe("correct");
    // a form with the wrong number of entries is left out
    expect(tableAlternatives(key.cells, ["Open; Close"])).toEqual([[], [], []]);
    expect(tableAlternatives(key.cells, ["Open; Close; Open"])).toEqual([["Open"], ["Close"], ["Open"]]);
    // semicolons come first, so an entry may hold a comma or a slash
    const two: AnswerKey = { kind: "table", cells: [["", "North and South"], ["", "East"]] };
    expect(tableAlternatives(two.cells, ["North, South; East"])).toEqual([["North, South"], ["East"]]);
    expect(gradeDeterministic({ kind: "table", cells: [["Up", ""], ["", "Down"]] }, ["Rise / Fall"], { table: [["rise", ""], ["", "fall"]] }).verdict).toBe("correct");
  });
  it("marks the other word from the bank wrong, and leaves an unknown wording to the tutor", () => {
    const key: AnswerKey = { kind: "table", cells: [["", "Opens"], ["", "Closes"], ["", "Opens"]] };
    const fill = (...words: string[]) => ({ table: words.map((w) => ["", w]) });
    const forms = ["Open; Close; Open"];
    expect(gradeDeterministic(key, forms, fill("opens", "closes", "close"))).toMatchObject({ verdict: "partial", detail: "2 of 3 cells match; wrong or empty: row 3, column 2" });
    expect(gradeDeterministic(key, forms, fill("close", "open", "closes")).verdict).toBe("incorrect");
    expect(gradeDeterministic(key, forms, fill("opens", "closes", "")).verdict).toBe("partial");
    const unknown = gradeDeterministic(key, forms, fill("opened", "close", "closes"));
    expect(unknown.verdict).toBe("needs_model");
    expect(unknown.detail).toBe("1 of 3 cells match; wording not recognised, to be judged by meaning: row 1, column 2; wrong or empty: row 3, column 2");
    expect(gradeDeterministic(key, [], fill("yes", "no", "yes")).verdict).toBe("needs_model");
    expect(unknown.detail.toLowerCase()).not.toMatch(/opens|closes/);
  });
  it("keeps number and maths cells exact whatever the accepted forms say", () => {
    const key: AnswerKey = { kind: "table", cells: [["", "3"], ["", "4"]] };
    expect(gradeDeterministic(key, ["3/4", "three; four"], { table: [["", "3"], ["", "5"]] }).verdict).toBe("partial");
    expect(gradeDeterministic(key, ["three; four"], { table: [["", "three"], ["", "four"]] }).verdict).toBe("incorrect");
    const letters: AnswerKey = { kind: "table", cells: [["", "C"], ["", "A"]] };
    expect(gradeDeterministic(letters, ["C, A"], { table: [["", "c"], ["", "b"]] }).verdict).toBe("partial");
    const mixed: AnswerKey = { kind: "table", cells: [["", "Yes", "12"], ["", "No", "7"]] };
    expect(gradeDeterministic(mixed, [], { table: [["", "yes", "12"], ["", "nope", "8"]] })).toMatchObject({ verdict: "needs_model", detail: "2 of 4 cells match; wording not recognised, to be judged by meaning: row 2, column 2; wrong or empty: row 2, column 3" });
  });
  it("never puts the key into the detail string", () => {
    const key: AnswerKey = { kind: "numeric", value: 4217, tolerance: null };
    expect(gradeDeterministic(key, [], { text: "9" }).detail).not.toContain("4217");
  });
});

import { z } from "zod";
import { FigureSpec } from "@/lib/figures/spec";
import { intervalsEqual, numberLineRegions, planeLinesEqual } from "@/lib/figures/regions";
import { compactMath, numbersClose, parseNumber } from "./normalize";
import { mathEquivalent } from "./relations";

export const AnswerKey = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("choice"), option_id: z.string() }),
  z.object({ kind: z.literal("numeric"), value: z.number(), tolerance: z.number().nullable() }),
  z.object({ kind: z.literal("expression"), expr: z.string() }),
  z.object({ kind: z.literal("text"), text: z.string() }),
  z.object({ kind: z.literal("table"), cells: z.array(z.array(z.string())) }),
  z.object({ kind: z.literal("graph"), figure: FigureSpec }),
]);
export type AnswerKey = z.infer<typeof AnswerKey>;

/** What the student (or the independent verifier) submitted. */
export const ResponseInput = z.object({
  text: z.string().max(4000).optional(),
  choice_id: z.string().max(20).optional(),
  graph: FigureSpec.optional(),
  table: z.array(z.array(z.string().max(200))).optional(),
});
export type ResponseInput = z.infer<typeof ResponseInput>;

export type Grade = {
  /** needs_model: code could not decide; a model has to judge. */
  verdict: "correct" | "partial" | "incorrect" | "needs_model";
  /** Safe to show the tutor; never contains the key. */
  detail: string;
};

export function cellsMatch(key: string, given: string): boolean {
  const a = parseNumber(key);
  const b = parseNumber(given);
  if (a !== null && b !== null) return numbersClose(a, b);
  if (compactMath(key) === compactMath(given)) return true;
  return mathEquivalent(key, given) === true;
}

export function gradeDeterministic(key: AnswerKey, acceptedForms: string[], resp: ResponseInput): Grade {
  switch (key.kind) {
    case "choice": {
      if (!resp.choice_id) return { verdict: "needs_model", detail: "no option selected" };
      return resp.choice_id === key.option_id
        ? { verdict: "correct", detail: "selected the keyed option" }
        : { verdict: "incorrect", detail: `selected option ${resp.choice_id}` };
    }
    case "numeric": {
      if (resp.text === undefined || !resp.text.trim()) return { verdict: "needs_model", detail: "no typed answer" };
      const n = parseNumber(resp.text);
      if (n === null) {
        if (acceptedForms.some((f) => compactMath(f) === compactMath(resp.text!)))
          return { verdict: "correct", detail: "matches an accepted form" };
        return { verdict: "needs_model", detail: "answer is not a plain number" };
      }
      if (numbersClose(n, key.value, key.tolerance)) return { verdict: "correct", detail: "number matches" };
      for (const f of acceptedForms) {
        const fv = parseNumber(f);
        if (fv !== null && numbersClose(n, fv, key.tolerance)) return { verdict: "correct", detail: "matches an accepted form" };
      }
      return { verdict: "incorrect", detail: "number does not match" };
    }
    case "expression": {
      if (resp.text === undefined || !resp.text.trim()) return { verdict: "needs_model", detail: "no typed answer" };
      const candidates = [key.expr, ...acceptedForms];
      let sawUnknown = false;
      for (const c of candidates) {
        if (compactMath(c) === compactMath(resp.text)) return { verdict: "correct", detail: "matches the expected form" };
        const eq = mathEquivalent(c, resp.text);
        if (eq === true) return { verdict: "correct", detail: "equivalent to the expected answer" };
        if (eq === null) sawUnknown = true;
      }
      return sawUnknown
        ? { verdict: "needs_model", detail: "could not parse the typed answer as maths" }
        : { verdict: "incorrect", detail: "not equivalent to the expected answer" };
    }
    case "text": {
      if (resp.text === undefined || !resp.text.trim()) return { verdict: "needs_model", detail: "no typed answer" };
      const given = compactMath(resp.text);
      if ([key.text, ...acceptedForms].some((f) => compactMath(f) === given))
        return { verdict: "correct", detail: "matches the expected wording" };
      return { verdict: "needs_model", detail: "free text needs judgement" };
    }
    case "table": {
      if (!resp.table) return { verdict: "needs_model", detail: "no table submitted" };
      let total = 0;
      let right = 0;
      const wrong: string[] = [];
      key.cells.forEach((row, r) =>
        row.forEach((cell, c) => {
          if (cell.trim() === "") return; // not a cell the student fills
          total++;
          const given = resp.table?.[r]?.[c] ?? "";
          if (given.trim() !== "" && cellsMatch(cell, given)) right++;
          else wrong.push(`row ${r + 1}, column ${c + 1}`);
        }),
      );
      if (total === 0) return { verdict: "needs_model", detail: "empty key" };
      if (right === total) return { verdict: "correct", detail: "every cell matches" };
      if (right === 0) return { verdict: "incorrect", detail: "no cells match" };
      return { verdict: "partial", detail: `${right} of ${total} cells match; wrong or empty: ${wrong.join("; ")}` };
    }
    case "graph": {
      if (!resp.graph) return { verdict: "needs_model", detail: "no graph submitted" };
      const k = key.figure;
      const g = resp.graph;
      if (k.kind !== g.kind) return { verdict: "incorrect", detail: "wrong kind of graph" };
      if (k.kind === "number_line" && g.kind === "number_line") {
        const kr = numberLineRegions(k);
        const gr = numberLineRegions(g);
        if (intervalsEqual(kr, gr)) return { verdict: "correct", detail: "graph matches" };
        const notes: string[] = [];
        const kEnds = kr.flatMap((i) => [i.lo, i.hi]).filter(Number.isFinite);
        const gEnds = gr.flatMap((i) => [i.lo, i.hi]).filter(Number.isFinite);
        const sameEnds = kEnds.length === gEnds.length && kEnds.every((v, i) => Math.abs(v - gEnds[i]) < 1e-9);
        notes.push(sameEnds ? "boundary value(s) right" : "boundary value(s) wrong");
        if (sameEnds) {
          const sameDir = kr.length === gr.length && kr.every((i, n) => (i.lo === -Infinity) === (gr[n].lo === -Infinity) && (i.hi === Infinity) === (gr[n].hi === Infinity));
          notes.push(sameDir ? "shading direction right; open/closed dot wrong" : "shading direction wrong");
        }
        return { verdict: sameEnds ? "partial" : "incorrect", detail: notes.join("; ") };
      }
      if (k.kind === "coordinate_plane" && g.kind === "coordinate_plane") {
        if (k.lines.length !== g.lines.length) return { verdict: "incorrect", detail: "wrong number of lines" };
        const used = new Set<number>();
        const allMatch = k.lines.every((kl) => {
          const idx = g.lines.findIndex((gl, i) => !used.has(i) && planeLinesEqual(kl, gl));
          if (idx >= 0) used.add(idx);
          return idx >= 0;
        });
        if (allMatch) return { verdict: "correct", detail: "graph matches" };
        if (k.lines.length === 1) {
          const a = k.lines[0];
          const b = g.lines[0];
          const sameLine = (a.slope === null ? b.slope === null : b.slope !== null && Math.abs(a.slope - b.slope) < 1e-6) && Math.abs(a.intercept - b.intercept) < 1e-6;
          if (sameLine) {
            const notes = [
              "boundary line right",
              a.style === b.style ? "solid/dashed right" : "solid/dashed wrong",
              a.shade === b.shade ? "shading side right" : "shading side wrong",
            ];
            return { verdict: "partial", detail: notes.join("; ") };
          }
        }
        return { verdict: "incorrect", detail: "boundary line does not match" };
      }
      return { verdict: "needs_model", detail: "unsupported graph comparison" };
    }
  }
}

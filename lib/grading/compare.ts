import { z } from "zod";
import { PRACTICE_TEXT_MAX } from "@/lib/practice/writing";
import { FigureSpec } from "@/lib/figures/spec";
import { intervalsEqual, numberLineRegions, planeLinesEqual } from "@/lib/figures/regions";
import { compactMath, numbersClose, parseNumber } from "./normalize";
import { looksLikeProse, mathEquivalent } from "./relations";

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
  text: z.string().max(PRACTICE_TEXT_MAX).optional(),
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

/** How two wordings are compared: case, spacing and a closing full stop do not count. */
const wording = (s: string) => compactMath(s).replace(/\.+$/, "");

/** A cell whose key is a word or a phrase, not a number or maths. */
const isWordCell = (key: string) => parseNumber(key) === null && looksLikeProse(key);

const FORM_SPLITS = [/;/, /[;/]/, /[;,]/, /[;,/]/];

/**
 * Other wordings each cell takes, in the order the student fills the cells (left to right, top to bottom).
 * An accepted form of a table is the whole table again, one entry for each cell he fills:
 * "Open; Close; Open; Close". Older sets separate the entries with commas or slashes, so the
 * first way of splitting that gives one entry per cell is used. A form that fits no way is left out.
 */
export function tableAlternatives(cells: string[][], acceptedForms: string[]): string[][] {
  const count = cells.flat().filter((c) => c.trim() !== "").length;
  const out: string[][] = Array.from({ length: count }, () => []);
  for (const form of acceptedForms) {
    for (const split of FORM_SPLITS) {
      const parts = form.split(split).map((p) => p.trim());
      if (parts.length !== count || parts.some((p) => !p)) continue;
      parts.forEach((p, i) => out[i].push(p));
      break;
    }
  }
  return out;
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
      const fills: { r: number; c: number; key: string }[] = [];
      key.cells.forEach((row, r) =>
        row.forEach((cell, c) => {
          if (cell.trim() !== "") fills.push({ r, c, key: cell }); // "" is not a cell the student fills
        }),
      );
      if (fills.length === 0) return { verdict: "needs_model", detail: "empty key" };
      const alternatives = tableAlternatives(key.cells, acceptedForms);
      // Other wordings count for word cells only: a number or a piece of maths is compared as maths.
      const accepted = fills.map((f, i) => (isWordCell(f.key) ? [f.key, ...alternatives[i]].map(wording) : []));
      const bank = new Set(accepted.flat());
      let right = 0;
      const wrong: string[] = [];
      const unsettled: string[] = [];
      fills.forEach((f, i) => {
        const given = resp.table?.[f.r]?.[f.c] ?? "";
        const where = `row ${f.r + 1}, column ${f.c + 1}`;
        if (given.trim() === "") wrong.push(where);
        else if (cellsMatch(f.key, given) || accepted[i].includes(wording(given))) right++;
        // A wording that belongs to another cell is the wrong word. One the table does not know may be
        // the right word in another form (open for Opens), which code cannot tell from a wrong one.
        else if (accepted[i].length && !bank.has(wording(given))) unsettled.push(where);
        else wrong.push(where);
      });
      const total = fills.length;
      if (right === total) return { verdict: "correct", detail: "every cell matches" };
      if (unsettled.length) {
        const rest = wrong.length ? `; wrong or empty: ${wrong.join("; ")}` : "";
        return { verdict: "needs_model", detail: `${right} of ${total} cells match; wording not recognised, to be judged by meaning: ${unsettled.join("; ")}${rest}` };
      }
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
        const used = new Set<number>();
        const matched = k.lines.filter((kl) => {
          const idx = g.lines.findIndex((gl, i) => !used.has(i) && planeLinesEqual(kl, gl));
          if (idx >= 0) used.add(idx);
          return idx >= 0;
        }).length;
        const linesRight = matched === k.lines.length && g.lines.length === k.lines.length;
        // Points count only when the key has some: a point he plots to help himself draw a line is not marked.
        const on = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
        const pointsRight = k.points.length === 0 || (k.points.length === g.points.length && k.points.every((kp) => g.points.some((gp) => on(kp, gp))));
        if (linesRight && pointsRight) return { verdict: "correct", detail: "graph matches" };
        const lineWord = k.lines.length === 1 ? "line" : "lines";
        if (linesRight) {
          const what = g.points.length === 0 ? "no point plotted" : g.points.length !== k.points.length ? `${g.points.length} points plotted where ${k.points.length} ${k.points.length === 1 ? "is" : "are"} asked for` : "plotted point in the wrong place";
          return { verdict: k.lines.length ? "partial" : "incorrect", detail: `${k.lines.length ? `${lineWord} right; ` : ""}${what}` };
        }
        const pointNote = k.points.length ? `; plotted point${k.points.length === 1 ? "" : "s"} ${pointsRight ? "right" : "missing or wrong"}` : "";
        if (k.lines.length > 1) {
          const count = g.lines.length === k.lines.length ? "" : `; ${g.lines.length} drawn where ${k.lines.length} are asked for`;
          return { verdict: matched > 0 ? "partial" : "incorrect", detail: `${matched} of ${k.lines.length} lines right${count}${pointNote}` };
        }
        if (k.lines.length !== g.lines.length) return { verdict: "incorrect", detail: `wrong number of lines${pointNote}` };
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
            return { verdict: "partial", detail: notes.join("; ") + pointNote };
          }
        }
        return { verdict: "incorrect", detail: `boundary line does not match${pointNote}` };
      }
      return { verdict: "needs_model", detail: "unsupported graph comparison" };
    }
  }
}

import { z } from "zod";
import { lineInBox } from "@/lib/figures/geometry";
import { FigureSpec, figureProblems } from "@/lib/figures/spec";
import { gradeDeterministic } from "@/lib/grading/compare";
import { leaksAnswer } from "@/lib/grading/leak";
import type { QuestionRow, QuestionSecretsRow } from "@/lib/types";

export const TeachFigures = z.array(FigureSpec);

function hasMarks(f: FigureSpec) {
  if (f.kind === "table") return false;
  return f.points.length > 0 || (f.kind === "coordinate_plane" ? f.lines.length > 0 : f.rays.length + f.segments.length > 0);
}

/** A graph choice needs one worked graph, even when all the options are graphs. */
export function exampleVisuals(q: QuestionRow, secrets: QuestionSecretsRow) {
  const originals = [q.figure, q.draw_base, ...(q.options ?? []).map((o) => o.figure)].filter((f): f is FigureSpec => !!f);
  const kinds = [...new Set(originals.map((f) => f.kind))];
  const { answer_key: key, accepted_forms: forms } = secrets;

  function usable(f: FigureSpec): boolean {
    if (figureProblems(f).length) return false;
    const labels: (string | null)[] = [];
    if (f.kind === "table") {
      if (!f.rows.length || f.rows.some((row) => row.some((cell) => !cell.trim()))) return false;
      labels.push(f.title, ...f.columns, ...f.rows.flat());
      if (key.kind === "table" && gradeDeterministic(key, forms, { table: f.rows }).verdict === "correct") return false;
      if (originals.some((o) => o.kind === "table" && JSON.stringify(o.rows) === JSON.stringify(f.rows))) return false;
    } else {
      if (!hasMarks(f)) return false;
      if (f.kind === "coordinate_plane") {
        if (Math.max(f.x_max - f.x_min, f.y_max - f.y_min) / f.grid_step > 60) return false;
        if (f.lines.some((l) => !lineInBox(f, l.slope, l.intercept))) return false;
        if (f.points.some((p) => p.x < f.x_min || p.x > f.x_max || p.y < f.y_min || p.y > f.y_max)) return false;
        labels.push(f.x_label, f.y_label, ...f.lines.map((l) => l.label));
      }
      labels.push(...f.points.map((p) => p.label));
      // Compare the actual marks, even if the axes, labels or zoom have changed.
      const matches = (figure: FigureSpec) => {
        if (!hasMarks(figure)) return false;
        return gradeDeterministic({ kind: "graph", figure }, [], { graph: f }).verdict === "correct";
      };
      if ((key.kind === "graph" && matches(key.figure)) || originals.some(matches)) return false;
    }
    return !labels.some((s) => s && (leaksAnswer(s, key, forms) || (key.kind === "numeric" && leaksAnswer(`answer is ${s}`, key, forms))));
  }

  function valid(figures: FigureSpec[] = []) {
    return figures.length === kinds.length && kinds.every((kind) => figures.some((f) => f.kind === kind)) && figures.every(usable);
  }
  return { kinds, valid };
}

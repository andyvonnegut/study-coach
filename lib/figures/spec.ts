import { z } from "zod";

/**
 * Figure specs. Questions never describe a graph in words: they carry one of
 * these as JSON and a React SVG component draws it. Every field is required
 * (nullable where optional) so the same schema works for structured outputs.
 */

export const DotStyle = z.enum(["open", "closed"]);
export type DotStyle = z.infer<typeof DotStyle>;

export const NumberLineSpec = z.object({
  kind: z.literal("number_line"),
  min: z.number(),
  max: z.number(),
  tick_step: z.number(),
  points: z.array(z.object({ x: z.number(), style: DotStyle, label: z.string().nullable() })),
  rays: z.array(
    z.object({ from: z.number(), from_style: DotStyle, direction: z.enum(["left", "right"]) }),
  ),
  segments: z.array(
    z.object({ from: z.number(), to: z.number(), from_style: DotStyle, to_style: DotStyle }),
  ),
});
export type NumberLineSpec = z.infer<typeof NumberLineSpec>;

export const PlaneLine = z.object({
  /** null means a vertical line x = intercept */
  slope: z.number().nullable(),
  /** y-intercept, or the x value for a vertical line */
  intercept: z.number(),
  style: z.enum(["solid", "dashed"]),
  shade: z.enum(["above", "below", "left", "right", "none"]),
  label: z.string().nullable(),
});
export type PlaneLine = z.infer<typeof PlaneLine>;

export const CoordinatePlaneSpec = z.object({
  kind: z.literal("coordinate_plane"),
  x_min: z.number(),
  x_max: z.number(),
  y_min: z.number(),
  y_max: z.number(),
  grid_step: z.number(),
  x_label: z.string().nullable(),
  y_label: z.string().nullable(),
  lines: z.array(PlaneLine),
  points: z.array(
    z.object({ x: z.number(), y: z.number(), style: DotStyle, label: z.string().nullable() }),
  ),
});
export type CoordinatePlaneSpec = z.infer<typeof CoordinatePlaneSpec>;

export const TableSpec = z.object({
  kind: z.literal("table"),
  title: z.string().nullable(),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.string())),
});
export type TableSpec = z.infer<typeof TableSpec>;

export const FigureSpec = z.discriminatedUnion("kind", [
  NumberLineSpec,
  CoordinatePlaneSpec,
  TableSpec,
]);
export type FigureSpec = z.infer<typeof FigureSpec>;

/** Sanity limits the schema itself cannot express. Returns a list of problems. */
export function figureProblems(f: FigureSpec): string[] {
  const out: string[] = [];
  if (f.kind === "number_line") {
    if (!(f.max > f.min)) out.push("number line max must be greater than min");
    if (!(f.tick_step > 0)) out.push("tick_step must be positive");
    else if ((f.max - f.min) / f.tick_step > 60) out.push("too many ticks");
    const inRange = (x: number) => x >= f.min && x <= f.max;
    for (const p of f.points) if (!inRange(p.x)) out.push(`point ${p.x} is off the line`);
    for (const r of f.rays) if (!inRange(r.from)) out.push(`ray start ${r.from} is off the line`);
    for (const s of f.segments) {
      if (!inRange(s.from) || !inRange(s.to)) out.push("segment is off the line");
      if (!(s.to > s.from)) out.push("segment must go left to right");
    }
  } else if (f.kind === "coordinate_plane") {
    if (!(f.x_max > f.x_min) || !(f.y_max > f.y_min)) out.push("plane ranges are empty");
    if (!(f.grid_step > 0)) out.push("grid_step must be positive");
    for (const l of f.lines) {
      if (l.slope === null && (l.shade === "above" || l.shade === "below"))
        out.push("vertical line must shade left or right");
      if (l.slope !== null && (l.shade === "left" || l.shade === "right"))
        out.push("non-vertical line must shade above or below");
    }
  } else {
    if (f.columns.length === 0) out.push("table needs columns");
    for (const r of f.rows)
      if (r.length !== f.columns.length) out.push("table row length does not match columns");
  }
  return out;
}

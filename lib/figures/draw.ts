import type { CoordinatePlaneSpec, DotStyle, NumberLineSpec, PlaneLine } from "./spec";

/** What the student builds by tapping, for a number line. Up to two boundary points. */
export type NumberLineDraft = {
  points: { x: number; style: DotStyle }[];
  /** one point: left/right. two points: between/outside. */
  shade: "left" | "right" | "between" | "outside" | null;
};

export const emptyNumberLineDraft: NumberLineDraft = { points: [], shade: null };

export function snap(value: number, step: number, min: number, max: number): number {
  const s = Math.round((value - min) / step) * step + min;
  return Math.min(max, Math.max(min, Math.round(s * 1e6) / 1e6));
}

/** Tap on the line: toggle a dot that is already there, otherwise place one (max two). */
export function tapNumberLine(draft: NumberLineDraft, x: number): NumberLineDraft {
  const hit = draft.points.findIndex((p) => Math.abs(p.x - x) < 1e-9);
  if (hit >= 0) {
    const points = draft.points.map((p, i) => (i === hit ? { ...p, style: p.style === "open" ? ("closed" as const) : ("open" as const) } : p));
    return { ...draft, points };
  }
  let points = [...draft.points, { x, style: "open" as DotStyle }];
  if (points.length > 2) {
    // replace whichever existing point is nearest the tap
    const nearest = draft.points.reduce((best, p, i) => (Math.abs(p.x - x) < Math.abs(draft.points[best].x - x) ? i : best), 0);
    points = draft.points.map((p, i) => (i === nearest ? { x, style: p.style } : p));
  }
  points.sort((a, b) => a.x - b.x);
  const shade = points.length === draft.points.length ? draft.shade : null;
  return { points, shade };
}

/** The structured figure a draft stands for: this is what gets graded, exactly. */
export function numberLineFromDraft(base: NumberLineSpec, draft: NumberLineDraft): NumberLineSpec {
  const out: NumberLineSpec = { ...base, points: [], rays: [], segments: [] };
  const [a, b] = draft.points;
  if (draft.points.length === 1) {
    if (draft.shade === "left" || draft.shade === "right") out.rays.push({ from: a.x, from_style: a.style, direction: draft.shade });
    else out.points.push({ x: a.x, style: a.style, label: null });
  } else if (draft.points.length === 2) {
    if (draft.shade === "between") out.segments.push({ from: a.x, to: b.x, from_style: a.style, to_style: b.style });
    else if (draft.shade === "outside") {
      out.rays.push({ from: a.x, from_style: a.style, direction: "left" });
      out.rays.push({ from: b.x, from_style: b.style, direction: "right" });
    } else {
      out.points.push({ x: a.x, style: a.style, label: null }, { x: b.x, style: b.style, label: null });
    }
  }
  return out;
}

/** With the eraser: take away the point nearest the tap, if one is within reach. */
export function eraseNumberLine(draft: NumberLineDraft, x: number, reach: number): NumberLineDraft {
  if (!draft.points.length) return draft;
  const nearest = draft.points.reduce((best, p, i) => (Math.abs(p.x - x) < Math.abs(draft.points[best].x - x) ? i : best), 0);
  if (Math.abs(draft.points[nearest].x - x) > reach) return draft;
  return { points: draft.points.filter((_, i) => i !== nearest), shade: null };
}

/**
 * What the drawing tools can make. The question writer is told the same limits
 * (FIGURE_GUIDE), and a question whose answer needs more is not kept (`undrawable`).
 */
export const MAX_PLANE_LINES = 3;
export const MAX_PLANE_POINTS = 4;

export type PlanePoint = { x: number; y: number };
export type PlaneLineDraft = { through: [PlanePoint, PlanePoint]; style: "solid" | "dashed"; shade: PlaneLine["shade"] };
/** What the student builds by tapping, for a plane: lines, plotted points, and the first tap of a line not yet finished. */
export type PlaneDraft = { lines: PlaneLineDraft[]; start: PlanePoint | null; dots: PlanePoint[] };

export const emptyPlaneDraft: PlaneDraft = { lines: [], start: null, dots: [] };

const at = (p: PlanePoint, x: number, y: number) => p.x === x && p.y === y;

/** A tap on a grid point with the line tool (two taps make a line) or the point tool (a tap plots a point, a second removes it). */
export function tapPlane(draft: PlaneDraft, x: number, y: number, tool: "line" | "point" = "line"): PlaneDraft {
  if (tool === "point") {
    if (draft.dots.some((d) => at(d, x, y))) return { ...draft, dots: draft.dots.filter((d) => !at(d, x, y)) };
    return draft.dots.length >= MAX_PLANE_POINTS ? draft : { ...draft, dots: [...draft.dots, { x, y }] };
  }
  if (!draft.start) return draft.lines.length >= MAX_PLANE_LINES ? draft : { ...draft, start: { x, y } };
  if (at(draft.start, x, y)) return { ...draft, start: null };
  return { ...draft, start: null, lines: [...draft.lines, { through: [draft.start, { x, y }], style: "solid", shade: "none" }] };
}

/** How far a tap is from a line, in graph units. */
function distance(line: PlaneLineDraft, x: number, y: number): number {
  const [p, q] = line.through;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  return Math.abs(dy * (x - p.x) - dx * (y - p.y)) / Math.hypot(dx, dy);
}

/** With the eraser: take away what is nearest the tap, a point before a line, if anything is within reach. */
export function erasePlane(draft: PlaneDraft, x: number, y: number, reach: number): PlaneDraft {
  const far = (p: PlanePoint) => Math.hypot(p.x - x, p.y - y);
  const dot = draft.dots.reduce<PlanePoint | null>((best, d) => (far(d) <= reach && (!best || far(d) < far(best)) ? d : best), null);
  if (dot) return { ...draft, dots: draft.dots.filter((d) => d !== dot) };
  if (draft.start && far(draft.start) <= reach) return { ...draft, start: null };
  const line = draft.lines.reduce<PlaneLineDraft | null>((best, l) => (distance(l, x, y) <= reach && (!best || distance(l, x, y) < distance(best, x, y)) ? l : best), null);
  return line ? { ...draft, lines: draft.lines.filter((l) => l !== line) } : draft;
}

export function lineFromDraft(line: PlaneLineDraft): PlaneLine {
  const [p, q] = line.through;
  if (p.x === q.x) {
    const shade = line.shade === "left" || line.shade === "right" ? line.shade : "none";
    return { slope: null, intercept: p.x, style: line.style, shade, label: null };
  }
  const slope = (q.y - p.y) / (q.x - p.x);
  const shade = line.shade === "above" || line.shade === "below" ? line.shade : "none";
  return { slope, intercept: p.y - slope * p.x, style: line.style, shade, label: null };
}

/** The structured figure a draft stands for: finished lines and plotted points. A line with one tap so far is not part of it. */
export function planeFromDraft(base: CoordinatePlaneSpec, draft: PlaneDraft): CoordinatePlaneSpec {
  return { ...base, lines: draft.lines.map(lineFromDraft), points: draft.dots.map((p) => ({ ...p, style: "closed" as const, label: null })) };
}

export const planeDrawn = (draft: PlaneDraft): boolean => draft.lines.length > 0 || draft.dots.length > 0;

const onStep = (v: number, min: number, step: number) => Math.abs((v - min) / step - Math.round((v - min) / step)) < 1e-6;

/** Why the drawing tools cannot make this answer, for a graph the student is asked to draw. Empty when they can. */
export function undrawable(graph: NumberLineSpec | CoordinatePlaneSpec): string[] {
  const out: string[] = [];
  if (graph.kind === "number_line") {
    const ends = [...graph.points.map((p) => p.x), ...graph.rays.map((r) => r.from), ...graph.segments.flatMap((s) => [s.from, s.to])];
    const distinct = [...new Set(ends.map((v) => Math.round(v * 1e6) / 1e6))];
    if (distinct.length > 2) out.push("the drawing tool places at most two boundary points on a number line");
    if (graph.segments.length > 1 || graph.rays.length > 2 || (graph.segments.length === 1 && graph.rays.length > 0)) out.push("the drawing tool shades one ray, one segment or two outward rays");
    if (distinct.some((v) => v < graph.min || v > graph.max || !onStep(v, graph.min, graph.tick_step))) out.push("every boundary value the student draws must be on a tick");
    return out;
  }
  if (graph.lines.length > MAX_PLANE_LINES) out.push(`the drawing tool draws at most ${MAX_PLANE_LINES} lines`);
  if (graph.points.length > MAX_PLANE_POINTS) out.push(`the drawing tool plots at most ${MAX_PLANE_POINTS} points`);
  const step = graph.grid_step;
  for (const p of graph.points) {
    const inside = p.x >= graph.x_min && p.x <= graph.x_max && p.y >= graph.y_min && p.y <= graph.y_max;
    if (!inside || !onStep(p.x, graph.x_min, step) || !onStep(p.y, graph.y_min, step)) out.push(`the point (${p.x}, ${p.y}) is not on a grid point the student can tap`);
  }
  for (const l of graph.lines) {
    let hits = 0;
    if (l.slope === null) hits = l.intercept >= graph.x_min && l.intercept <= graph.x_max && onStep(l.intercept, graph.x_min, step) ? 2 : 0;
    else {
      for (let x = graph.x_min; x <= graph.x_max + 1e-9; x += step) {
        const y = l.slope * x + l.intercept;
        if (y >= graph.y_min - 1e-9 && y <= graph.y_max + 1e-9 && onStep(y, graph.y_min, step)) hits++;
      }
    }
    if (hits < 2) out.push("a line the student draws must pass through at least two grid points inside the window");
  }
  return out;
}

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

export type PlaneDraft = {
  points: { x: number; y: number }[];
  style: "solid" | "dashed";
  shade: PlaneLine["shade"];
};

export const emptyPlaneDraft: PlaneDraft = { points: [], style: "solid", shade: "none" };

export function tapPlane(draft: PlaneDraft, x: number, y: number): PlaneDraft {
  const hit = draft.points.findIndex((p) => p.x === x && p.y === y);
  if (hit >= 0) return { ...draft, points: draft.points.filter((_, i) => i !== hit), shade: "none" };
  const points = draft.points.length >= 2 ? [draft.points[1], { x, y }] : [...draft.points, { x, y }];
  const wasVertical = draft.points.length === 2 && draft.points[0].x === draft.points[1].x;
  const isVertical = points.length === 2 && points[0].x === points[1].x;
  return { ...draft, points, shade: wasVertical === isVertical ? draft.shade : "none" };
}

export function lineFromDraft(draft: PlaneDraft): PlaneLine | null {
  if (draft.points.length !== 2) return null;
  const [p, q] = draft.points;
  if (p.x === q.x) {
    const shade = draft.shade === "left" || draft.shade === "right" ? draft.shade : "none";
    return { slope: null, intercept: p.x, style: draft.style, shade, label: null };
  }
  const slope = (q.y - p.y) / (q.x - p.x);
  const shade = draft.shade === "above" || draft.shade === "below" ? draft.shade : "none";
  return { slope, intercept: p.y - slope * p.x, style: draft.style, shade, label: null };
}

export function planeFromDraft(base: CoordinatePlaneSpec, draft: PlaneDraft): CoordinatePlaneSpec {
  const line = lineFromDraft(draft);
  return {
    ...base,
    lines: line ? [line] : [],
    points: line ? [] : draft.points.map((p) => ({ ...p, style: "closed" as const, label: null })),
  };
}

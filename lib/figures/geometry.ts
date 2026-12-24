import type { CoordinatePlaneSpec, NumberLineSpec } from "./spec";

/**
 * Pure layout: figure spec in, list of SVG primitives out. Kept free of React
 * so it can be unit tested and shared by the static and interactive views.
 */

export type SvgEl =
  | { tag: "line"; x1: number; y1: number; x2: number; y2: number; cls: string; dashed?: boolean }
  | { tag: "circle"; cx: number; cy: number; r: number; cls: string; filled: boolean }
  | { tag: "text"; x: number; y: number; text: string; cls: string; anchor: "start" | "middle" | "end" }
  | { tag: "polygon"; points: [number, number][]; cls: string };

export type Scene = { width: number; height: number; elements: SvgEl[]; label: string };

const round = (n: number) => Math.round(n * 100) / 100;

export function formatTick(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
}

// ---------- number line ----------

export const NL = { width: 340, height: 76, pad: 26, axisY: 34 };

export function nlScale(spec: Pick<NumberLineSpec, "min" | "max">) {
  const span = spec.max - spec.min || 1;
  const toPx = (x: number) => round(NL.pad + ((x - spec.min) / span) * (NL.width - 2 * NL.pad));
  const toValue = (px: number) => spec.min + ((px - NL.pad) / (NL.width - 2 * NL.pad)) * span;
  return { toPx, toValue };
}

export function numberLineScene(spec: NumberLineSpec): Scene {
  const { toPx } = nlScale(spec);
  const y = NL.axisY;
  const els: SvgEl[] = [];
  const left = 6;
  const right = NL.width - 6;

  // axis with arrowheads
  els.push({ tag: "line", x1: left, y1: y, x2: right, y2: y, cls: "axis" });
  els.push({ tag: "polygon", points: [[left - 4, y], [left + 4, y - 4], [left + 4, y + 4]], cls: "axis-arrow" });
  els.push({ tag: "polygon", points: [[right + 4, y], [right - 4, y - 4], [right - 4, y + 4]], cls: "axis-arrow" });

  // ticks and labels (thin the labels if crowded)
  const count = Math.round((spec.max - spec.min) / spec.tick_step);
  const labelEvery = Math.max(1, Math.ceil(count / 12));
  for (let i = 0; i <= count; i++) {
    const v = spec.min + i * spec.tick_step;
    const px = toPx(v);
    els.push({ tag: "line", x1: px, y1: y - 5, x2: px, y2: y + 5, cls: "tick" });
    if (i % labelEvery === 0) {
      els.push({ tag: "text", x: px, y: y + 22, text: formatTick(v), cls: "tick-label", anchor: "middle" });
    }
  }

  // shaded rays and segments
  for (const r of spec.rays) {
    const from = toPx(r.from);
    const to = r.direction === "left" ? left + 4 : right - 4;
    els.push({ tag: "line", x1: from, y1: y, x2: to, y2: y, cls: "shade" });
    const tip = r.direction === "left" ? left - 4 : right + 4;
    const back = r.direction === "left" ? left + 6 : right - 6;
    els.push({ tag: "polygon", points: [[tip, y], [back, y - 6], [back, y + 6]], cls: "shade-arrow" });
  }
  for (const s of spec.segments) {
    els.push({ tag: "line", x1: toPx(s.from), y1: y, x2: toPx(s.to), y2: y, cls: "shade" });
  }

  // dots on top
  const dots: { x: number; style: "open" | "closed"; label: string | null }[] = [
    ...spec.rays.map((r) => ({ x: r.from, style: r.from_style, label: null })),
    ...spec.segments.flatMap((s) => [
      { x: s.from, style: s.from_style, label: null },
      { x: s.to, style: s.to_style, label: null },
    ]),
    ...spec.points,
  ];
  for (const d of dots) {
    els.push({ tag: "circle", cx: toPx(d.x), cy: y, r: 6, cls: `dot dot-${d.style}`, filled: d.style === "closed" });
    if (d.label) els.push({ tag: "text", x: toPx(d.x), y: y - 13, text: d.label, cls: "dot-label", anchor: "middle" });
  }

  return { width: NL.width, height: NL.height, elements: els, label: describeNumberLine(spec) };
}

/** Short accessible name. Says what kind of figure it is without giving away the reading. */
function describeNumberLine(spec: NumberLineSpec): string {
  return `Number line from ${formatTick(spec.min)} to ${formatTick(spec.max)}`;
}

// ---------- coordinate plane ----------

export const CP = { size: 320, pad: 22 };

export function cpScale(spec: Pick<CoordinatePlaneSpec, "x_min" | "x_max" | "y_min" | "y_max">) {
  const inner = CP.size - 2 * CP.pad;
  const xSpan = spec.x_max - spec.x_min || 1;
  const ySpan = spec.y_max - spec.y_min || 1;
  return {
    toPx: (x: number, y: number): [number, number] => [
      round(CP.pad + ((x - spec.x_min) / xSpan) * inner),
      round(CP.size - CP.pad - ((y - spec.y_min) / ySpan) * inner),
    ],
    toValue: (px: number, py: number): [number, number] => [
      spec.x_min + ((px - CP.pad) / inner) * xSpan,
      spec.y_min + ((CP.size - CP.pad - py) / inner) * ySpan,
    ],
  };
}

type Pt = [number, number];

/** Keep the part of a polygon where keep(p) >= 0 (Sutherland–Hodgman against one edge). */
export function clipHalfPlane(poly: Pt[], side: (p: Pt) => number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = side(a);
    const db = side(b);
    if (da >= 0) out.push(a);
    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  return out;
}

/** The two points where a line crosses the visible box, or null if it misses. */
export function lineInBox(
  spec: Pick<CoordinatePlaneSpec, "x_min" | "x_max" | "y_min" | "y_max">,
  slope: number | null,
  intercept: number,
): [Pt, Pt] | null {
  if (slope === null) {
    if (intercept < spec.x_min || intercept > spec.x_max) return null;
    return [[intercept, spec.y_min], [intercept, spec.y_max]];
  }
  const box: Pt[] = [
    [spec.x_min, spec.y_min],
    [spec.x_max, spec.y_min],
    [spec.x_max, spec.y_max],
    [spec.x_min, spec.y_max],
  ];
  const hits: Pt[] = [];
  for (let i = 0; i < 4; i++) {
    const a = box[i];
    const b = box[(i + 1) % 4];
    const da = a[1] - (slope * a[0] + intercept);
    const db = b[1] - (slope * b[0] + intercept);
    if (da === 0) hits.push(a);
    else if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      hits.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
  }
  if (hits.length < 2) return null;
  hits.sort((p, q) => p[0] - q[0]);
  return [hits[0], hits[hits.length - 1]];
}

export function coordinatePlaneScene(spec: CoordinatePlaneSpec): Scene {
  const { toPx } = cpScale(spec);
  const els: SvgEl[] = [];
  const box: Pt[] = [
    [spec.x_min, spec.y_min],
    [spec.x_max, spec.y_min],
    [spec.x_max, spec.y_max],
    [spec.x_min, spec.y_max],
  ];

  // shading first so the grid stays visible through it
  for (const l of spec.lines) {
    if (l.shade === "none") continue;
    const sign = l.shade === "above" || l.shade === "right" ? 1 : -1;
    const side = (p: Pt) =>
      sign * (l.slope === null ? p[0] - l.intercept : p[1] - (l.slope * p[0] + l.intercept));
    const poly = clipHalfPlane(box, side);
    if (poly.length >= 3) {
      els.push({ tag: "polygon", points: poly.map((p) => toPx(p[0], p[1])), cls: "half-plane" });
    }
  }

  // grid
  const nx = Math.round((spec.x_max - spec.x_min) / spec.grid_step);
  const ny = Math.round((spec.y_max - spec.y_min) / spec.grid_step);
  const labelEveryX = Math.max(1, Math.ceil(nx / 10));
  const labelEveryY = Math.max(1, Math.ceil(ny / 10));
  const axisX = Math.min(Math.max(0, spec.x_min), spec.x_max);
  const axisY = Math.min(Math.max(0, spec.y_min), spec.y_max);
  for (let i = 0; i <= nx; i++) {
    const x = spec.x_min + i * spec.grid_step;
    const [px, top] = toPx(x, spec.y_max);
    const [, bottom] = toPx(x, spec.y_min);
    const isAxis = Math.abs(x - axisX) < 1e-9;
    els.push({ tag: "line", x1: px, y1: top, x2: px, y2: bottom, cls: isAxis ? "axis" : "grid" });
    if (!isAxis && i % labelEveryX === 0) {
      const [, ay] = toPx(x, axisY);
      els.push({ tag: "text", x: px, y: ay + 12, text: formatTick(x), cls: "tick-label", anchor: "middle" });
    }
  }
  for (let j = 0; j <= ny; j++) {
    const y = spec.y_min + j * spec.grid_step;
    const [leftPx, py] = toPx(spec.x_min, y);
    const [rightPx] = toPx(spec.x_max, y);
    const isAxis = Math.abs(y - axisY) < 1e-9;
    els.push({ tag: "line", x1: leftPx, y1: py, x2: rightPx, y2: py, cls: isAxis ? "axis" : "grid" });
    if (!isAxis && j % labelEveryY === 0) {
      const [ax] = toPx(axisX, y);
      els.push({ tag: "text", x: ax - 5, y: py + 3, text: formatTick(y), cls: "tick-label", anchor: "end" });
    }
  }
  const [xLabelX, xLabelY] = toPx(spec.x_max, axisY);
  els.push({ tag: "text", x: xLabelX + 4, y: xLabelY - 6, text: spec.x_label ?? "x", cls: "axis-label", anchor: "start" });
  const [yLabelX, yLabelY] = toPx(axisX, spec.y_max);
  els.push({ tag: "text", x: yLabelX + 6, y: yLabelY - 6, text: spec.y_label ?? "y", cls: "axis-label", anchor: "start" });

  // boundary lines
  for (const l of spec.lines) {
    const seg = lineInBox(spec, l.slope, l.intercept);
    if (!seg) continue;
    const [a, b] = [toPx(seg[0][0], seg[0][1]), toPx(seg[1][0], seg[1][1])];
    els.push({ tag: "line", x1: a[0], y1: a[1], x2: b[0], y2: b[1], cls: "boundary", dashed: l.style === "dashed" });
    if (l.label) els.push({ tag: "text", x: b[0] - 4, y: b[1] + 14, text: l.label, cls: "dot-label", anchor: "end" });
  }

  for (const p of spec.points) {
    const [px, py] = toPx(p.x, p.y);
    els.push({ tag: "circle", cx: px, cy: py, r: 5, cls: `dot dot-${p.style}`, filled: p.style === "closed" });
    if (p.label) els.push({ tag: "text", x: px + 8, y: py - 8, text: p.label, cls: "dot-label", anchor: "start" });
  }

  return {
    width: CP.size,
    height: CP.size,
    elements: els,
    label: `Coordinate plane, x from ${formatTick(spec.x_min)} to ${formatTick(spec.x_max)}, y from ${formatTick(spec.y_min)} to ${formatTick(spec.y_max)}`,
  };
}

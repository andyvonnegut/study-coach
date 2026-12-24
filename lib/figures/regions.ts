import type { NumberLineSpec, PlaneLine } from "./spec";

/** A stretch of the number line. lo/hi may be ±Infinity. */
export type Interval = { lo: number; hi: number; loClosed: boolean; hiClosed: boolean };

const EPS = 1e-9;
const same = (a: number, b: number) => a === b || Math.abs(a - b) < EPS;

/** Turn the shaded parts of a number line into a canonical, merged interval list. */
export function numberLineRegions(spec: Pick<NumberLineSpec, "points" | "rays" | "segments">): Interval[] {
  const raw: Interval[] = [];
  for (const r of spec.rays) {
    raw.push(
      r.direction === "left"
        ? { lo: -Infinity, hi: r.from, loClosed: false, hiClosed: r.from_style === "closed" }
        : { lo: r.from, hi: Infinity, loClosed: r.from_style === "closed", hiClosed: false },
    );
  }
  for (const s of spec.segments) {
    raw.push({ lo: s.from, hi: s.to, loClosed: s.from_style === "closed", hiClosed: s.to_style === "closed" });
  }
  for (const p of spec.points) {
    if (p.style === "closed") raw.push({ lo: p.x, hi: p.x, loClosed: true, hiClosed: true });
  }
  return mergeIntervals(raw);
}

export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = [...list].sort((a, b) => a.lo - b.lo || Number(b.loClosed) - Number(a.loClosed));
  const out: Interval[] = [];
  for (const cur of sorted) {
    const last = out[out.length - 1];
    if (!last) {
      out.push({ ...cur });
      continue;
    }
    const touches =
      cur.lo < last.hi - EPS || (same(cur.lo, last.hi) && (cur.loClosed || last.hiClosed));
    if (touches) {
      if (cur.hi > last.hi + EPS) {
        last.hi = cur.hi;
        last.hiClosed = cur.hiClosed;
      } else if (same(cur.hi, last.hi)) {
        last.hiClosed = last.hiClosed || cur.hiClosed;
      }
    } else {
      out.push({ ...cur });
    }
  }
  return out;
}

export function intervalsEqual(a: Interval[], b: Interval[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    return (
      same(x.lo, y.lo) &&
      same(x.hi, y.hi) &&
      (x.lo === -Infinity || x.loClosed === y.loClosed) &&
      (x.hi === Infinity || x.hiClosed === y.hiClosed)
    );
  });
}

export function regionContains(regions: Interval[], x: number): boolean {
  return regions.some((r) => {
    const aboveLo = x > r.lo + EPS || (same(x, r.lo) && r.loClosed);
    const belowHi = x < r.hi - EPS || (same(x, r.hi) && r.hiClosed);
    return aboveLo && belowHi;
  });
}

export function planeLinesEqual(a: PlaneLine, b: PlaneLine): boolean {
  const slopeSame =
    a.slope === null || b.slope === null ? a.slope === b.slope : Math.abs(a.slope - b.slope) < 1e-6;
  return slopeSame && Math.abs(a.intercept - b.intercept) < 1e-6 && a.style === b.style && a.shade === b.shade;
}

/** Is the point (x, y) in the shaded half-plane of this line? On the line counts only if solid. */
export function planeContains(line: PlaneLine, x: number, y: number): boolean | null {
  if (line.shade === "none") return null;
  const d = line.slope === null ? x - line.intercept : y - (line.slope * x + line.intercept);
  if (Math.abs(d) < EPS) return line.style === "solid";
  const positiveSide = line.shade === "above" || line.shade === "right";
  return positiveSide ? d > 0 : d < 0;
}

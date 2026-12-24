import type { FigureSpec } from "@/lib/figures/spec";
import { numberLineRegions, planeContains, regionContains } from "@/lib/figures/regions";
import { evaluateRelation, parseRelation } from "./relations";

/**
 * Does a drawn figure show exactly the inequality it is supposed to show?
 * This is what catches a closed dot on a strict "<", a ray pointing the wrong
 * way, or a solid boundary line on a strict inequality.
 */
export function figureMatchesRelation(
  figure: FigureSpec,
  relationText: string,
): { ok: boolean | null; reason: string } {
  const rel = parseRelation(relationText);
  if (!rel) return { ok: null, reason: `could not parse "${relationText}"` };

  if (figure.kind === "number_line") {
    if (rel.vars.length !== 1) return { ok: null, reason: "number line needs a one-variable inequality" };
    const v = rel.vars[0];
    const regions = numberLineRegions(figure);
    const xs = new Set<number>();
    const step = figure.tick_step / 4;
    for (let x = figure.min; x <= figure.max + 1e-9; x += step) xs.add(Math.round(x * 1e6) / 1e6);
    const edges = regions.flatMap((r) => [r.lo, r.hi]).filter(Number.isFinite);
    for (const p of figure.points) edges.push(p.x);
    for (const e of edges) [e, e - 1e-4, e + 1e-4].forEach((x) => xs.add(x));
    for (const x of xs) {
      const want = evaluateRelation(rel, { [v]: x });
      if (want === null) continue;
      if (regionContains(regions, x) !== want) {
        const onEdge = edges.some((e) => Math.abs(e - x) < 1e-9);
        return {
          ok: false,
          reason: onEdge
            ? `open/closed dot at ${x} does not match ${relationText}`
            : `shading at ${Math.round(x * 100) / 100} does not match ${relationText}`,
        };
      }
    }
    return { ok: true, reason: "number line matches" };
  }

  if (figure.kind === "coordinate_plane") {
    if (figure.lines.length !== 1) return { ok: null, reason: "only single-line planes are checked" };
    const line = figure.lines[0];
    if (line.shade === "none") return { ok: null, reason: "no shading to check" };
    const [vx, vy] = rel.vars.length === 2 ? rel.vars : rel.vars[0] === "y" ? ["x", "y"] : [rel.vars[0] ?? "x", "y"];
    const scope = (x: number, y: number) => ({ [vx]: x, [vy]: y });
    const xs = [figure.x_min + 0.37, (figure.x_min + figure.x_max) / 2 + 0.11, figure.x_max - 0.53, 0.5];
    const ys = [figure.y_min + 0.41, (figure.y_min + figure.y_max) / 2 - 0.23, figure.y_max - 0.19, -0.5];
    for (const x of xs) {
      for (const y of ys) {
        const want = evaluateRelation(rel, scope(x, y));
        const got = planeContains(line, x, y);
        if (want === null || got === null) continue;
        if (want !== got) return { ok: false, reason: `shaded side does not match ${relationText}` };
      }
    }
    // points on the boundary decide solid vs dashed
    for (const t of [-1.5, 0.5, 2.5]) {
      const [x, y] = line.slope === null ? [line.intercept, t] : [t, line.slope * t + line.intercept];
      const want = evaluateRelation(rel, scope(x, y));
      if (want === null) continue;
      if (want !== (line.style === "solid"))
        return { ok: false, reason: `${line.style} boundary does not match ${relationText}` };
    }
    return { ok: true, reason: "plane matches" };
  }

  return { ok: null, reason: "tables are not checked against relations" };
}

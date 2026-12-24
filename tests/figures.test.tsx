import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Figure } from "@/components/figures/Figure";
import { lineFromDraft, numberLineFromDraft, tapNumberLine, tapPlane, emptyNumberLineDraft, emptyPlaneDraft } from "@/lib/figures/draw";
import { clipHalfPlane, coordinatePlaneScene, lineInBox, nlScale, numberLineScene } from "@/lib/figures/geometry";
import { intervalsEqual, numberLineRegions, planeContains } from "@/lib/figures/regions";
import { figureProblems, FigureSpec, type CoordinatePlaneSpec, type NumberLineSpec } from "@/lib/figures/spec";
import { figureMatchesRelation } from "@/lib/grading/figureAgreement";

const line = (over: Partial<NumberLineSpec> = {}): NumberLineSpec => ({
  kind: "number_line", min: -5, max: 5, tick_step: 1, points: [], rays: [], segments: [], ...over,
});
const plane = (over: Partial<CoordinatePlaneSpec> = {}): CoordinatePlaneSpec => ({
  kind: "coordinate_plane", x_min: -5, x_max: 5, y_min: -5, y_max: 5, grid_step: 1, x_label: null, y_label: null, lines: [], points: [], ...over,
});

describe("number line renderer", () => {
  it("draws ticks, labels, a shaded ray and the right kind of dot", () => {
    const scene = numberLineScene(line({ rays: [{ from: 3, from_style: "closed", direction: "left" }] }));
    const ticks = scene.elements.filter((e) => e.tag === "line" && e.cls === "tick");
    expect(ticks).toHaveLength(11);
    const labels = scene.elements.filter((e) => e.tag === "text" && e.cls === "tick-label").map((e) => (e as { text: string }).text);
    expect(labels).toEqual(["-5", "-4", "-3", "-2", "-1", "0", "1", "2", "3", "4", "5"]);
    const shade = scene.elements.find((e) => e.tag === "line" && e.cls === "shade") as { x1: number; x2: number };
    expect(shade.x1).toBe(nlScale({ min: -5, max: 5 }).toPx(3));
    expect(shade.x2).toBeLessThan(shade.x1); // goes left
    const dot = scene.elements.find((e) => e.tag === "circle") as { cx: number; filled: boolean };
    expect(dot.cx).toBe(shade.x1);
    expect(dot.filled).toBe(true);
  });
  it("draws an open dot hollow", () => {
    const scene = numberLineScene(line({ rays: [{ from: -2, from_style: "open", direction: "right" }] }));
    expect((scene.elements.find((e) => e.tag === "circle") as { filled: boolean }).filled).toBe(false);
  });
  it("draws compound regions: a segment has two dots, an 'or' has two rays", () => {
    const seg = numberLineScene(line({ segments: [{ from: -1, to: 4, from_style: "closed", to_style: "open" }] }));
    expect(seg.elements.filter((e) => e.tag === "circle").map((e) => (e as { filled: boolean }).filled)).toEqual([true, false]);
    const or = numberLineScene(line({ rays: [{ from: -1, from_style: "open", direction: "left" }, { from: 4, from_style: "open", direction: "right" }] }));
    expect(or.elements.filter((e) => e.tag === "line" && e.cls === "shade")).toHaveLength(2);
  });
  it("thins labels on a long line instead of overlapping them", () => {
    const scene = numberLineScene(line({ min: 0, max: 40, tick_step: 1 }));
    expect(scene.elements.filter((e) => e.tag === "text").length).toBeLessThanOrEqual(13);
  });
  it("renders real SVG with an accessible name that does not give the answer away", () => {
    const html = renderToStaticMarkup(<Figure spec={line({ rays: [{ from: 3, from_style: "closed", direction: "left" }] })} />);
    expect(html).toContain("<svg");
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Number line from -5 to 5"');
    expect(html).toContain("<circle");
    expect(html).not.toMatch(/less than|greater than|closed dot/i);
  });
});

describe("coordinate plane renderer", () => {
  it("clips a boundary line to the grid and dashes strict inequalities", () => {
    const spec = plane({ lines: [{ slope: 2, intercept: 1, style: "dashed", shade: "above", label: null }] });
    expect(lineInBox(spec, 2, 1)).toEqual([[-3, -5], [2, 5]]);
    const boundary = coordinatePlaneScene(spec).elements.find((e) => e.tag === "line" && e.cls === "boundary") as { dashed?: boolean };
    expect(boundary.dashed).toBe(true);
    const html = renderToStaticMarkup(<Figure spec={spec} />);
    expect(html).toContain("stroke-dasharray");
    expect(html).toContain('data-kind="half-plane"');
  });
  it("shades the correct half-plane", () => {
    const box: [number, number][] = [[-5, -5], [5, -5], [5, 5], [-5, 5]];
    const above = clipHalfPlane(box, (p) => p[1] - 0); // y >= 0
    expect(Math.min(...above.map((p) => p[1]))).toBe(0);
    expect(Math.max(...above.map((p) => p[1]))).toBe(5);
    const l = { slope: 1, intercept: 0, style: "solid" as const, shade: "below" as const, label: null };
    expect(planeContains(l, 2, 0)).toBe(true);
    expect(planeContains(l, 0, 2)).toBe(false);
    expect(planeContains(l, 1, 1)).toBe(true); // on a solid line
    expect(planeContains({ ...l, style: "dashed" }, 1, 1)).toBe(false);
  });
  it("handles vertical lines and labelled points", () => {
    const spec = plane({ lines: [{ slope: null, intercept: 2, style: "solid", shade: "left", label: null }], points: [{ x: 1, y: 1, style: "closed", label: "A" }] });
    const scene = coordinatePlaneScene(spec);
    const b = scene.elements.find((e) => e.tag === "line" && e.cls === "boundary") as { x1: number; x2: number };
    expect(b.x1).toBe(b.x2);
    expect(scene.elements.some((e) => e.tag === "text" && (e as { text: string }).text === "A")).toBe(true);
  });
});

describe("table renderer", () => {
  it("renders a labelled table", () => {
    const html = renderToStaticMarkup(<Figure spec={{ kind: "table", title: "Tickets", columns: ["x", "y"], rows: [["1", "3"], ["2", "5"]] }} />);
    expect(html).toContain("<caption");
    expect(html).toContain("<th");
    expect(html.match(/<td/g)).toHaveLength(4);
  });
});

describe("figure spec validation", () => {
  it("accepts good specs and rejects malformed ones", () => {
    expect(FigureSpec.safeParse(line()).success).toBe(true);
    expect(FigureSpec.safeParse({ kind: "pie_chart" }).success).toBe(false);
    expect(figureProblems(line({ rays: [{ from: 9, from_style: "open", direction: "left" }] }))).toHaveLength(1);
    expect(figureProblems(plane({ lines: [{ slope: null, intercept: 1, style: "solid", shade: "above", label: null }] }))).toHaveLength(1);
    expect(figureProblems({ kind: "table", title: null, columns: ["a", "b"], rows: [["1"]] })).toHaveLength(1);
  });
});

describe("regions and figure/answer agreement", () => {
  it("turns shading into intervals, merging overlaps", () => {
    const a = numberLineRegions(line({ segments: [{ from: -1, to: 2, from_style: "closed", to_style: "closed" }, { from: 2, to: 4, from_style: "closed", to_style: "open" }] }));
    expect(a).toEqual([{ lo: -1, hi: 4, loClosed: true, hiClosed: false }]);
    expect(intervalsEqual(a, numberLineRegions(line({ segments: [{ from: -1, to: 4, from_style: "closed", to_style: "open" }] })))).toBe(true);
  });
  it("requires a closed dot for <= and an open dot for <", () => {
    const closed = line({ rays: [{ from: 3, from_style: "closed", direction: "left" }] });
    const open = line({ rays: [{ from: 3, from_style: "open", direction: "left" }] });
    expect(figureMatchesRelation(closed, "x <= 3").ok).toBe(true);
    expect(figureMatchesRelation(open, "x < 3").ok).toBe(true);
    const wrong = figureMatchesRelation(open, "x <= 3");
    expect(wrong.ok).toBe(false);
    expect(wrong.reason).toContain("open/closed dot");
    expect(figureMatchesRelation(closed, "x >= 3").ok).toBe(false); // wrong direction
    expect(figureMatchesRelation(closed, "3 >= x").ok).toBe(true); // equivalent form
  });
  it("checks compound number lines", () => {
    const between = line({ segments: [{ from: -2, to: 3, from_style: "open", to_style: "closed" }] });
    expect(figureMatchesRelation(between, "-2 < x <= 3").ok).toBe(true);
    expect(figureMatchesRelation(between, "x < -2 or x >= 3").ok).toBe(false);
  });
  it("checks solid/dashed and shaded side on the plane", () => {
    const fig = plane({ lines: [{ slope: 2, intercept: 1, style: "dashed", shade: "above", label: null }] });
    expect(figureMatchesRelation(fig, "y > 2x + 1").ok).toBe(true);
    expect(figureMatchesRelation(fig, "y >= 2x + 1").ok).toBe(false);
    expect(figureMatchesRelation(fig, "y < 2x + 1").ok).toBe(false);
  });
});

describe("interactive drawing produces a structured, gradable figure", () => {
  it("tap places a point, tap again toggles open/closed, shading makes a ray", () => {
    let d = tapNumberLine(emptyNumberLineDraft, 3);
    expect(d.points).toEqual([{ x: 3, style: "open" }]);
    d = tapNumberLine(d, 3);
    expect(d.points[0].style).toBe("closed");
    const fig = numberLineFromDraft(line(), { ...d, shade: "left" });
    expect(fig.rays).toEqual([{ from: 3, from_style: "closed", direction: "left" }]);
    expect(figureMatchesRelation(fig, "x <= 3").ok).toBe(true);
  });
  it("two points make a segment or two rays", () => {
    let d = tapNumberLine(tapNumberLine(emptyNumberLineDraft, 4), -1);
    expect(d.points.map((p) => p.x)).toEqual([-1, 4]);
    expect(numberLineFromDraft(line(), { ...d, shade: "between" }).segments).toHaveLength(1);
    expect(numberLineFromDraft(line(), { ...d, shade: "outside" }).rays).toHaveLength(2);
    d = tapNumberLine(d, 2); // a third tap moves the nearest point
    expect(d.points.map((p) => p.x)).toEqual([-1, 2]);
  });
  it("two taps on the plane define the boundary line", () => {
    const d = tapPlane(tapPlane(emptyPlaneDraft, 0, 1), 1, 3);
    expect(lineFromDraft({ ...d, style: "dashed", shade: "above" })).toEqual({ slope: 2, intercept: 1, style: "dashed", shade: "above", label: null });
    const v = tapPlane(tapPlane(emptyPlaneDraft, 2, 0), 2, 4);
    expect(lineFromDraft({ ...v, shade: "left" })).toMatchObject({ slope: null, intercept: 2, shade: "left" });
  });
});

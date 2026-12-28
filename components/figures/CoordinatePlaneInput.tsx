"use client";

import { useRef, useState } from "react";
import { coordinatePlaneScene, cpScale } from "@/lib/figures/geometry";
import { emptyPlaneDraft, erasePlane, MAX_PLANE_LINES, MAX_PLANE_POINTS, planeDrawn, planeFromDraft, snap, tapPlane, type PlaneDraft, type PlaneLineDraft } from "@/lib/figures/draw";
import type { CoordinatePlaneSpec } from "@/lib/figures/spec";
import { SceneSvg } from "./Figure";

const btn = (on: boolean) =>
  `rounded-lg border px-3 py-2 text-sm font-medium ${on ? "border-indigo-600 bg-indigo-600 text-white" : "border-stone-300 bg-white text-stone-800"}`;
const TOOLS = [["line", "Line"], ["point", "Point"], ["erase", "Eraser"]] as const;
type Tool = (typeof TOOLS)[number][0];

/**
 * Draw on the plane: with Line, tap two grid points for each line; with Point,
 * tap to plot a point; with Eraser, tap a line or a point to take it away.
 * Each line can be solid or dashed and shaded on one side.
 */
export function CoordinatePlaneInput({ base, value, onChange, disabled }: {
  base: CoordinatePlaneSpec;
  value: PlaneDraft;
  onChange: (v: PlaneDraft) => void;
  disabled?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [tool, setTool] = useState<Tool>("line");
  const scene = coordinatePlaneScene(planeFromDraft(base, value));
  const { toPx, toValue } = cpScale(base);

  const place = (clientX: number, clientY: number) => {
    const svg = ref.current;
    if (!svg || disabled) return;
    const box = svg.getBoundingClientRect();
    const [vx, vy] = toValue(((clientX - box.left) / box.width) * scene.width, ((clientY - box.top) / box.height) * scene.height);
    if (tool === "erase") onChange(erasePlane(value, vx, vy, base.grid_step * 0.6));
    else onChange(tapPlane(value, snap(vx, base.grid_step, base.x_min, base.x_max), snap(vy, base.grid_step, base.y_min, base.y_max), tool));
  };

  const setLine = (i: number, patch: Partial<PlaneLineDraft>) => onChange({ ...value, lines: value.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) });
  const full = value.lines.length >= MAX_PLANE_LINES;
  const help =
    tool === "erase" ? (planeDrawn(value) || value.start ? "Tap a line or a point to erase it." : "Nothing to erase yet.")
    : tool === "point" ? (value.dots.length >= MAX_PLANE_POINTS ? "Erase a point to plot another." : "Tap the grid to plot a point. Tap it again to remove it.")
    : value.start ? "Tap a second point on the same line."
    : full ? "Erase a line to draw another."
    : value.lines.length ? "Tap two points to draw another line."
    : "Tap two points the line passes through.";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Drawing tool">
        {TOOLS.map(([id, label]) => (
          <button key={id} type="button" disabled={disabled} aria-pressed={tool === id} className={btn(tool === id)} onClick={() => setTool(id)}>{label}</button>
        ))}
        {(planeDrawn(value) || value.start) && (
          <button type="button" disabled={disabled} className="rounded-lg px-3 py-2 text-sm text-stone-600 underline" onClick={() => onChange(emptyPlaneDraft)}>Clear all</button>
        )}
      </div>
      <SceneSvg scene={scene} svgRef={ref} className={`w-full max-w-xs h-auto touch-none select-none rounded-lg bg-white ring-1 ring-stone-200 ${tool === "erase" ? "cursor-pointer" : "cursor-crosshair"}`} onPointerDown={(e) => place(e.clientX, e.clientY)}>
        {value.lines.map((l, i) => l.through.map((p, k) => {
          const [px, py] = toPx(p.x, p.y);
          return <circle key={`${i}-${k}`} cx={px} cy={py} r={3} fill="#4f46e5" />;
        }))}
        {value.lines.length > 1 && value.lines.map((l, i) => {
          const [px, py] = toPx(l.through[0].x, l.through[0].y);
          return <text key={i} x={px + 6} y={py - 6} fontSize={12} fontWeight={700} fill="#4f46e5">{i + 1}</text>;
        })}
        {value.start && (() => {
          const [px, py] = toPx(value.start.x, value.start.y);
          return <circle cx={px} cy={py} r={5} fill="none" stroke="#4f46e5" strokeWidth={2} />;
        })()}
      </SceneSvg>
      <p className="text-sm text-stone-600">{help}</p>
      {value.lines.map((l, i) => {
        const sides = l.through[0].x === l.through[1].x ? (["left", "right"] as const) : (["above", "below"] as const);
        return (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-stone-700">{value.lines.length > 1 ? `Line ${i + 1}` : "Line"}</span>
            {(["solid", "dashed"] as const).map((s) => (
              <button key={s} type="button" disabled={disabled} aria-pressed={l.style === s} className={btn(l.style === s)} onClick={() => setLine(i, { style: s })}>{s === "solid" ? "Solid" : "Dashed"}</button>
            ))}
            {sides.map((s) => (
              <button key={s} type="button" disabled={disabled} aria-pressed={l.shade === s} className={btn(l.shade === s)} onClick={() => setLine(i, { shade: l.shade === s ? "none" : s })}>Shade {s}</button>
            ))}
            <button type="button" disabled={disabled} aria-label={`Erase line ${i + 1}`} className="rounded-lg px-2 py-2 text-sm text-stone-600 underline" onClick={() => onChange({ ...value, lines: value.lines.filter((_, n) => n !== i) })}>Erase</button>
          </div>
        );
      })}
    </div>
  );
}

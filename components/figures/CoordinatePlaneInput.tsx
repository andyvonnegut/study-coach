"use client";

import { useRef } from "react";
import { coordinatePlaneScene, cpScale } from "@/lib/figures/geometry";
import { planeFromDraft, snap, tapPlane, type PlaneDraft } from "@/lib/figures/draw";
import type { CoordinatePlaneSpec } from "@/lib/figures/spec";
import { SceneSvg } from "./Figure";

const btn = (on: boolean) =>
  `rounded-lg border px-3 py-2 text-sm font-medium ${on ? "border-indigo-600 bg-indigo-600 text-white" : "border-stone-300 bg-white text-stone-800"}`;

/** Tap two grid points to draw the boundary line, choose solid or dashed, then the side to shade. */
export function CoordinatePlaneInput({ base, value, onChange, disabled }: {
  base: CoordinatePlaneSpec;
  value: PlaneDraft;
  onChange: (v: PlaneDraft) => void;
  disabled?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const scene = coordinatePlaneScene(planeFromDraft(base, value));
  const { toPx } = cpScale(base);

  const place = (clientX: number, clientY: number) => {
    const svg = ref.current;
    if (!svg || disabled) return;
    const box = svg.getBoundingClientRect();
    const [vx, vy] = cpScale(base).toValue(((clientX - box.left) / box.width) * scene.width, ((clientY - box.top) / box.height) * scene.height);
    onChange(tapPlane(value, snap(vx, base.grid_step, base.x_min, base.x_max), snap(vy, base.grid_step, base.y_min, base.y_max)));
  };

  const hasLine = value.points.length === 2;
  const vertical = hasLine && value.points[0].x === value.points[1].x;
  const sides = vertical ? (["left", "right"] as const) : (["above", "below"] as const);

  return (
    <div className="space-y-3">
      <SceneSvg scene={scene} svgRef={ref} className="w-full max-w-xs h-auto touch-none select-none cursor-crosshair rounded-lg bg-white ring-1 ring-stone-200" onPointerDown={(e) => place(e.clientX, e.clientY)}>
        {hasLine && value.points.map((p, i) => {
          const [px, py] = toPx(p.x, p.y);
          return <circle key={i} cx={px} cy={py} r={4} fill="#4f46e5" />;
        })}
      </SceneSvg>
      <p className="text-sm text-stone-600">
        {hasLine ? "Tap a new point to move the line." : `Tap two points the boundary line passes through (${value.points.length} of 2).`}
      </p>
      {hasLine && (
        <div className="flex flex-wrap gap-2">
          {(["solid", "dashed"] as const).map((s) => (
            <button key={s} type="button" disabled={disabled} aria-pressed={value.style === s} className={btn(value.style === s)} onClick={() => onChange({ ...value, style: s })}>
              {s === "solid" ? "Solid line" : "Dashed line"}
            </button>
          ))}
          {sides.map((s) => (
            <button key={s} type="button" disabled={disabled} aria-pressed={value.shade === s} className={btn(value.shade === s)} onClick={() => onChange({ ...value, shade: s })}>
              Shade {s}
            </button>
          ))}
          <button type="button" disabled={disabled} className="rounded-lg px-3 py-2 text-sm text-stone-600 underline" onClick={() => onChange({ points: [], style: "solid", shade: "none" })}>
            Clear
          </button>
        </div>
      )}
    </div>
  );
}

"use client";

import { useRef, useState } from "react";
import { nlScale, numberLineScene } from "@/lib/figures/geometry";
import { eraseNumberLine, numberLineFromDraft, snap, tapNumberLine, type NumberLineDraft } from "@/lib/figures/draw";
import type { NumberLineSpec } from "@/lib/figures/spec";
import { SceneSvg } from "./Figure";

const btn = (on: boolean) =>
  `rounded-lg border px-3 py-2 text-sm font-medium ${on ? "border-indigo-600 bg-indigo-600 text-white" : "border-stone-300 bg-white text-stone-800"}`;

/** Tap to place a point, tap it again to switch open/closed, then pick the shading. With the eraser on, tap a point to take it away. */
export function NumberLineInput({ base, value, onChange, disabled }: {
  base: NumberLineSpec;
  value: NumberLineDraft;
  onChange: (v: NumberLineDraft) => void;
  disabled?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [erasing, setErasing] = useState(false);
  const spec = numberLineFromDraft(base, value);
  const scene = numberLineScene(spec);

  const place = (clientX: number) => {
    const svg = ref.current;
    if (!svg || disabled) return;
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * scene.width;
    const raw = nlScale(base).toValue(px);
    if (erasing) {
      const next = eraseNumberLine(value, raw, base.tick_step * 0.6);
      onChange(next);
      if (!next.points.length) setErasing(false);
    } else onChange(tapNumberLine(value, snap(raw, base.tick_step, base.min, base.max)));
  };

  const n = value.points.length;
  const options: { id: NonNullable<NumberLineDraft["shade"]>; label: string }[] =
    n === 1 ? [{ id: "left", label: "← Shade left" }, { id: "right", label: "Shade right →" }]
    : n === 2 ? [{ id: "between", label: "Shade between" }, { id: "outside", label: "Shade outside" }]
    : [];

  return (
    <div className="space-y-3">
      <SceneSvg scene={scene} svgRef={ref} className="w-full max-w-md h-auto touch-none select-none cursor-pointer rounded-lg bg-white ring-1 ring-stone-200" onPointerDown={(e) => place(e.clientX)} />
      <p className="text-sm text-stone-600">
        {n === 0 ? "Tap the line to place a point." : erasing ? "Tap a point to erase it." : "Tap a point to switch between open ○ and closed ●. Tap elsewhere to add a second point."}
      </p>
      <div className="flex flex-wrap gap-2">
        {value.points.map((p, i) => (
          <button key={i} type="button" disabled={disabled} className={btn(false)} onClick={() => onChange(tapNumberLine(value, p.x))}>
            Point at {p.x}: {p.style === "open" ? "○ open" : "● closed"}
          </button>
        ))}
        {options.map((o) => (
          <button key={o.id} type="button" disabled={disabled} aria-pressed={value.shade === o.id} className={btn(value.shade === o.id)} onClick={() => onChange({ ...value, shade: o.id })}>
            {o.label}
          </button>
        ))}
        {n > 0 && (
          <>
            <button type="button" disabled={disabled} aria-pressed={erasing} className={btn(erasing)} onClick={() => setErasing(!erasing)}>
              Eraser
            </button>
            <button type="button" disabled={disabled} className="rounded-lg px-3 py-2 text-sm text-stone-600 underline" onClick={() => { setErasing(false); onChange({ points: [], shade: null }); }}>
              Clear all
            </button>
          </>
        )}
      </div>
    </div>
  );
}

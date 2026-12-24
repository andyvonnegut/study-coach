import type { FigureSpec } from "@/lib/figures/spec";
import { coordinatePlaneScene, numberLineScene, type Scene, type SvgEl } from "@/lib/figures/geometry";

const INK = "#1c1917";
const ACCENT = "#4f46e5";

function styleFor(cls: string): React.SVGProps<SVGElement> {
  if (cls === "axis") return { stroke: INK, strokeWidth: 1.5 };
  if (cls === "axis-arrow") return { fill: INK };
  if (cls === "tick") return { stroke: INK, strokeWidth: 1 };
  if (cls === "grid") return { stroke: "#d6d3d1", strokeWidth: 0.75 };
  if (cls === "shade") return { stroke: ACCENT, strokeWidth: 5, strokeLinecap: "round" };
  if (cls === "shade-arrow") return { fill: ACCENT };
  if (cls === "half-plane") return { fill: ACCENT, fillOpacity: 0.18 };
  if (cls === "boundary") return { stroke: ACCENT, strokeWidth: 2.5 };
  if (cls.startsWith("dot dot-closed")) return { fill: ACCENT, stroke: ACCENT, strokeWidth: 2 };
  if (cls.startsWith("dot dot-open")) return { fill: "#ffffff", stroke: ACCENT, strokeWidth: 2 };
  if (cls === "tick-label") return { fill: "#57534e", fontSize: 10 };
  if (cls === "axis-label") return { fill: INK, fontSize: 11, fontStyle: "italic" };
  if (cls === "dot-label") return { fill: ACCENT, fontSize: 11, fontWeight: 600 };
  return {};
}

export function SceneElements({ elements }: { elements: SvgEl[] }) {
  return (
    <>
      {elements.map((el, i) => {
        const style = styleFor(el.cls) as Record<string, unknown>;
        if (el.tag === "line")
          return <line key={i} x1={el.x1} y1={el.y1} x2={el.x2} y2={el.y2} data-kind={el.cls} strokeDasharray={el.dashed ? "7 5" : undefined} {...style} />;
        if (el.tag === "circle")
          return <circle key={i} cx={el.cx} cy={el.cy} r={el.r} data-kind={el.cls} data-filled={el.filled} {...style} />;
        if (el.tag === "polygon")
          return <polygon key={i} points={el.points.map((p) => p.join(",")).join(" ")} data-kind={el.cls} {...style} />;
        return (
          <text key={i} x={el.x} y={el.y} textAnchor={el.anchor} data-kind={el.cls} {...style}>
            {el.text}
          </text>
        );
      })}
    </>
  );
}

export function SceneSvg({ scene, children, className, svgRef, onPointerDown }: {
  scene: Scene;
  children?: React.ReactNode;
  className?: string;
  svgRef?: React.Ref<SVGSVGElement>;
  onPointerDown?: React.PointerEventHandler<SVGSVGElement>;
}) {
  return (
    <svg
      ref={svgRef}
      role="img"
      aria-label={scene.label}
      viewBox={`0 0 ${scene.width} ${scene.height}`}
      className={className ?? "w-full max-w-md h-auto select-none"}
      onPointerDown={onPointerDown}
    >
      <SceneElements elements={scene.elements} />
      {children}
    </svg>
  );
}

/** Draws any figure spec. Graphs are always real SVG, never a text description. */
export function Figure({ spec, className }: { spec: FigureSpec; className?: string }) {
  if (spec.kind === "number_line") return <SceneSvg scene={numberLineScene(spec)} className={className} />;
  if (spec.kind === "coordinate_plane")
    return <SceneSvg scene={coordinatePlaneScene(spec)} className={className ?? "w-full max-w-xs h-auto select-none"} />;
  return (
    <div className="overflow-x-auto">
      <table className="border-collapse text-sm">
        {spec.title && <caption className="mb-1 text-left font-medium text-stone-700">{spec.title}</caption>}
        <thead>
          <tr>
            {spec.columns.map((c, i) => (
              <th key={i} scope="col" className="border border-stone-300 bg-stone-100 px-3 py-1.5 text-left font-semibold">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className="border border-stone-300 px-3 py-1.5 tabular-nums">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

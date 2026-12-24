"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Stroke = { erase: boolean; points: { x: number; y: number }[] };

/**
 * A place to work things out. Nothing here is saved or sent anywhere: it is
 * the student's own scrap paper. Give it a new `key` to start a clean sheet.
 */
export function ScratchPad({ className = "" }: { className?: string }) {
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [erasing, setErasing] = useState(false);
  const [text, setText] = useState("");
  const [count, setCount] = useState(0); // strokes on the sheet, for enabling Undo / Clear
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const current = useRef<Stroke | null>(null);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of current.current ? [...strokes.current, current.current] : strokes.current) {
      ctx.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
      ctx.strokeStyle = "#1c1917";
      ctx.fillStyle = "#1c1917";
      ctx.lineWidth = s.erase ? 22 : 2.4;
      const [first, ...rest] = s.points;
      if (!first) continue;
      if (rest.length === 0) {
        ctx.beginPath();
        ctx.arc(first.x, first.y, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (const p of rest) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }, []);

  // Keep the drawing sharp and in place when the box changes size.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const fit = () => {
      const ratio = window.devicePixelRatio || 1;
      const { width, height } = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      paint();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [paint, mode]);

  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    current.current = { erase: erasing, points: [at(e)] };
    paint();
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!current.current) return;
    current.current.points.push(at(e));
    paint();
  };
  const end = () => {
    if (!current.current) return;
    strokes.current.push(current.current);
    current.current = null;
    setCount(strokes.current.length);
    paint();
  };
  const undo = () => {
    strokes.current.pop();
    setCount(strokes.current.length);
    paint();
  };
  const clear = () => {
    if (mode === "type") return setText("");
    strokes.current = [];
    setCount(0);
    paint();
  };

  const tab = (on: boolean) => `rounded-lg px-2.5 py-1.5 text-sm font-medium ${on ? "bg-stone-800 text-white" : "text-stone-700 hover:bg-stone-100"}`;
  const tool = "rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm font-medium disabled:opacity-40";

  return (
    <section aria-label="Scratch pad" className={`flex flex-col rounded-2xl bg-white shadow-sm ring-1 ring-stone-200 ${className}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 px-3 py-2.5">
        <h2 className="mr-1 text-base font-bold text-stone-900">✏️ Scratch pad</h2>
        <div className="flex gap-1" role="group" aria-label="Scratch pad mode">
          <button type="button" aria-pressed={mode === "draw"} className={tab(mode === "draw")} onClick={() => setMode("draw")}>Draw</button>
          <button type="button" aria-pressed={mode === "type"} className={tab(mode === "type")} onClick={() => setMode("type")}>Type</button>
        </div>
        <div className="ml-auto flex gap-1.5">
          {mode === "draw" && (
            <>
              <button type="button" aria-pressed={erasing} className={`${tool} ${erasing ? "border-indigo-600 bg-indigo-50 text-indigo-900" : ""}`} onClick={() => setErasing(!erasing)}>Eraser</button>
              <button type="button" className={tool} onClick={undo} disabled={count === 0}>Undo</button>
            </>
          )}
          <button type="button" className={tool} onClick={clear} disabled={mode === "draw" ? count === 0 : text === ""}>Clear</button>
        </div>
      </div>
      <p className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        <strong>Scrap paper, just for you.</strong> Nothing here is graded, saved or shown to the tutor or your parents, and it clears on the next question. Put your real answer in the <strong>Your answer</strong> box.
      </p>
      <div className="relative min-h-0 flex-1">
        {mode === "draw" ? (
          <canvas
            ref={canvasRef}
            aria-label="Drawing area for working things out"
            className={`absolute inset-0 h-full w-full touch-none rounded-b-2xl bg-[linear-gradient(#f5f5f4_1px,transparent_1px),linear-gradient(90deg,#f5f5f4_1px,transparent_1px)] bg-[size:24px_24px] ${erasing ? "cursor-cell" : "cursor-crosshair"}`}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          />
        ) : (
          <textarea
            aria-label="Typing area for working things out"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Work it out here. This isn't your answer and nobody else sees it."
            className="absolute inset-0 h-full w-full resize-none rounded-b-2xl bg-white p-4 font-mono text-base leading-relaxed outline-none"
          />
        )}
      </div>
    </section>
  );
}

"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Markdown } from "@/components/Markdown";
import type { WorkedExample } from "@/lib/session/teach";

/**
 * "Teach me" pop-up: a similar problem solved one step at a time. Each step
 * first asks him what he would do, and shows the working only when he asks.
 * He can also ask the tutor about the example. Stays mounted while closed so
 * his place and his questions are kept if he reopens it. He can drag it by its
 * heading to see the page underneath; it never leaves the page.
 */
type Line = { role: "student" | "tutor"; content: string };

export function TeachModal({ example, sessionId, open, onClose }: { example: WorkedExample; sessionId: string; open: boolean; onClose: () => void }) {
  const [shown, setShown] = useState(0); // how many steps are revealed
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const moved = useRef({ x: 0, y: 0 }); // how far he has dragged it from its usual place
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const justDragged = useRef(false);
  const total = example.steps.length;
  const done = shown >= total;

  useEffect(() => {
    if (!open) return;
    boxRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  /** Put the pop-up (x, y) away from its usual place, stopping at the edges of the page. */
  const moveTo = useCallback((x: number, y: number) => {
    const box = boxRef.current;
    const page = pageRef.current;
    if (!box || !page) return;
    const b = box.getBoundingClientRect();
    const p = page.getBoundingClientRect();
    const left = b.left - moved.current.x; // where it sits before any dragging
    const top = b.top - moved.current.y;
    const nx = Math.max(p.left - left, Math.min(x, p.right - left - b.width));
    const ny = Math.max(p.top - top, Math.min(y, p.bottom - top - b.height));
    moved.current = { x: nx, y: ny };
    box.style.transform = `translate(${nx}px, ${ny}px)`;
  }, []);

  // Put it back where he left it, and pull it back inside whenever it grows or the window shrinks.
  useLayoutEffect(() => {
    if (!open) return;
    const box = boxRef.current;
    const page = pageRef.current;
    if (!box || !page) return;
    box.style.transform = `translate(${moved.current.x}px, ${moved.current.y}px)`;
    const keepInside = () => moveTo(moved.current.x, moved.current.y);
    keepInside();
    const sizes = new ResizeObserver(keepInside);
    sizes.observe(box);
    sizes.observe(page);
    return () => sizes.disconnect();
  }, [open, moveTo]);

  useEffect(() => {
    if (shown > 0 || lines.length > 0) tailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [shown, lines.length, asking]);

  async function ask(text: string) {
    const message = text.trim();
    if (!message || asking) return;
    const history = lines.slice(-12);
    setDraft("");
    setProblem(null);
    setLines((l) => [...l, { role: "student", content: message }]);
    setAsking(true);
    try {
      const res = await fetch("/api/student/teach/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, message, opened: shown, history }),
      });
      const j = (await res.json().catch(() => null)) as { reply?: string; error?: string } | null;
      if (!res.ok || !j?.reply) throw new Error(j?.error ?? "Something went wrong. Try again.");
      setLines((l) => [...l, { role: "tutor", content: j.reply! }]);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setAsking(false);
    }
  }

  if (!open) return null;

  return createPortal(
    <div ref={pageRef} className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/50 p-0 sm:items-center sm:p-4"
      onPointerDown={() => { justDragged.current = false; }}
      onClick={(e) => { if (e.target === e.currentTarget && !justDragged.current) onClose(); }}>
      <div ref={boxRef} role="dialog" aria-modal="true" aria-labelledby="teach-title" tabIndex={-1} className="flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl">
        <div className="flex cursor-grab touch-none select-none items-start gap-3 border-b border-stone-200 px-5 py-4 active:cursor-grabbing"
          onPointerDown={(e) => {
            if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
            drag.current = { px: e.clientX, py: e.clientY, x: moved.current.x, y: moved.current.y };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            justDragged.current = true; // so letting go over the dimmed page does not close it
            moveTo(d.x + e.clientX - d.px, d.y + e.clientY - d.py);
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}>
          <div className="min-w-0 flex-1">
            <h2 id="teach-title" className="text-lg font-bold">Teach me: a similar problem</h2>
            <p className="text-sm text-stone-600">This is a different problem of the same kind, worked out step by step. Your own question is still waiting for you.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg border border-stone-300 px-2.5 py-1 text-lg leading-none">×</button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-xl bg-indigo-50 p-4 ring-1 ring-indigo-200">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-indigo-800">Example problem</p>
            <Markdown className="text-lg leading-relaxed">{example.problem}</Markdown>
          </div>

          <ol className="space-y-3">
            {example.steps.slice(0, shown).map((s, i) => (
              <li key={i} className="rounded-xl border border-stone-200 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Step {i + 1} of {total}</p>
                {s.ask.trim() && <Markdown className="mt-1 text-sm italic text-stone-600">{s.ask}</Markdown>}
                <Markdown className="mt-2 leading-relaxed">{s.work}</Markdown>
                {s.why.trim() && <Markdown className="mt-2 rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-800">{`**Why:** ${s.why}`}</Markdown>}
              </li>
            ))}
          </ol>

          {!done && (
            <div className="rounded-xl border-2 border-dashed border-indigo-300 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-indigo-800">Step {shown + 1} of {total}: think first</p>
              <Markdown className="mt-1 text-base">{example.steps[shown].ask.trim() || "What would you do next?"}</Markdown>
            </div>
          )}

          {done && (
            <div className="rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-800">The idea to take with you</p>
              <Markdown>{example.takeaway}</Markdown>
            </div>
          )}

          {(lines.length > 0 || asking) && (
            <div className="space-y-2 border-t border-stone-200 pt-4" aria-live="polite">
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Your questions about this example</p>
              {lines.map((m, i) => (
                <div key={i} className={m.role === "student" ? "flex justify-end" : "flex justify-start"}>
                  <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${m.role === "student" ? "bg-indigo-600 text-white" : "bg-stone-100 text-stone-900"}`}>
                    {m.role === "tutor" ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                  </div>
                </div>
              ))}
              {asking && <div className="flex justify-start"><div className="rounded-2xl bg-stone-100 px-3.5 py-2.5 text-stone-500">Thinking…</div></div>}
            </div>
          )}
          {problem && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{problem}</p>}
          <div ref={tailRef} />
        </div>

        <div className="border-t border-stone-200 px-5 pt-3">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(draft); }}>
            <label htmlFor="teach-ask" className="sr-only">Ask the tutor about this example</label>
            <input id="teach-ask" value={draft} maxLength={600} onChange={(e) => setDraft(e.target.value)} disabled={asking}
              placeholder={shown > 0 ? `Ask about step ${Math.min(shown, total)}…` : "Ask about this example…"}
              className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
            <button disabled={asking || !draft.trim()} className="rounded-xl bg-stone-800 px-4 py-2.5 font-semibold text-white disabled:opacity-40">Ask</button>
          </form>
          {shown > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {["Why did we do that?", "Can you explain this step another way?"].map((t) => (
                <button key={t} type="button" disabled={asking} onClick={() => void ask(`About step ${Math.min(shown, total)}: ${t}`)} className="rounded-full border border-stone-300 px-3 py-1 text-sm text-stone-700 disabled:opacity-50">{t}</button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 px-5 py-3">
          {shown > 0 && !done && <button type="button" onClick={() => setShown(total)} className="text-sm text-stone-600 underline">Show all steps</button>}
          {done ? (
            <button type="button" onClick={onClose} className="ml-auto rounded-xl bg-emerald-600 px-4 py-2.5 font-semibold text-white">Now try my question →</button>
          ) : (
            <button type="button" onClick={() => setShown(shown + 1)} className="ml-auto rounded-xl bg-indigo-600 px-4 py-2.5 font-semibold text-white">
              {shown === 0 ? "Show me step 1" : `Show me step ${shown + 1}`}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

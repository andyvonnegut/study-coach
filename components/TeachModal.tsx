"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Markdown } from "@/components/Markdown";
import type { WorkedExample } from "@/lib/session/teach";

/**
 * "Teach me" pop-up: a similar problem solved one step at a time. Each step
 * first asks him what he would do, and shows the working only when he asks.
 */
export function TeachModal({ example, onClose }: { example: WorkedExample; onClose: () => void }) {
  const [shown, setShown] = useState(0); // how many steps are revealed
  const boxRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  const total = example.steps.length;
  const done = shown >= total;

  useEffect(() => {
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
  }, [onClose]);

  useEffect(() => {
    if (shown > 0) tailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [shown]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/50 p-0 sm:items-center sm:p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={boxRef} role="dialog" aria-modal="true" aria-labelledby="teach-title" tabIndex={-1} className="flex max-h-[92dvh] w-full max-w-2xl flex-col rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl">
        <div className="flex items-start gap-3 border-b border-stone-200 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="teach-title" className="text-lg font-bold">📘 Teach me: a similar problem</h2>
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
          <div ref={tailRef} />
        </div>

        <div className="flex items-center gap-3 border-t border-stone-200 px-5 py-3">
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

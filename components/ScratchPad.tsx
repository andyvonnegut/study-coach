"use client";

import { useId } from "react";
import { WritingCount } from "@/components/practice/WritingCount";
import { PRACTICE_TEXT_MAX } from "@/lib/practice/writing";

/** A text box for working things out. What is in it is saved with each answer he checks. */
export function ScratchPad({ value, onChange, className = "", compact = false }: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  compact?: boolean;
}) {
  const noteId = useId();
  return (
    <section aria-label="Scratch pad" className={`flex flex-col rounded-2xl bg-white shadow-sm ring-1 ring-stone-200 ${className}`}>
      <div className={`flex items-center gap-2 border-b border-stone-200 px-3 ${compact ? "py-1" : "py-2.5"}`}>
        <h2 className="text-base font-bold text-stone-900">✏️ Scratch pad</h2>
        <button type="button" className="ml-auto rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm font-medium disabled:opacity-40" onClick={() => onChange("")} disabled={value === ""}>Clear</button>
      </div>
      <p id={noteId} className={`border-b border-amber-200 bg-amber-50 px-3 text-amber-950 ${compact ? "py-1 text-xs" : "py-2 text-sm"}`}>
        {compact ? "Ungraded. Saved for your parents when you check your answer." : (
          <><strong>Scratch work is ungraded.</strong> Copy your final draft into <strong>Your answer</strong>. When you check an answer, your parents can see your saved notes. The tutor can&apos;t.</>
        )}
      </p>
      <textarea
        aria-label="Scratch pad"
        aria-describedby={noteId}
        value={value}
        maxLength={PRACTICE_TEXT_MAX}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Plan your answer or draft it here…"
        className={`min-h-0 w-full flex-1 resize-none bg-white font-mono text-base leading-relaxed outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-200 ${compact ? "px-3 py-1" : "p-4"}`}
      />
      <div className="px-3 pb-2 text-right"><WritingCount value={value} /></div>
    </section>
  );
}

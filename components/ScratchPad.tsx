"use client";

/** How much of the scratch pad is kept with each answer. The server trims to the same length. */
export const SCRATCH_MAX = 500;

/** A text box for working things out. What is in it is saved with each answer he checks. */
export function ScratchPad({ value, onChange, className = "" }: { value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <section aria-label="Scratch pad" className={`flex flex-col rounded-2xl bg-white shadow-sm ring-1 ring-stone-200 ${className}`}>
      <div className="flex items-center gap-2 border-b border-stone-200 px-3 py-2.5">
        <h2 className="text-base font-bold text-stone-900">✏️ Scratch pad</h2>
        <span className={`ml-auto text-xs tabular-nums ${value.length >= SCRATCH_MAX ? "font-semibold text-amber-700" : "text-stone-500"}`}>{value.length} / {SCRATCH_MAX}</span>
        <button type="button" className="rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm font-medium disabled:opacity-40" onClick={() => onChange("")} disabled={value === ""}>Clear</button>
      </div>
      <p id="scratch-note" className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
        <strong>Your working-out space. It is not graded.</strong> What you type here is saved with your answer when you press <strong>Check my answer</strong>, so your parents can see how you worked it out. The tutor doesn&apos;t read it. Put your real answer in the <strong>Your answer</strong> box.
      </p>
      <textarea
        aria-label="Scratch pad"
        aria-describedby="scratch-note"
        value={value}
        maxLength={SCRATCH_MAX}
        onChange={(e) => onChange(e.target.value.slice(0, SCRATCH_MAX))}
        placeholder="Work it out here, step by step…"
        className="min-h-0 w-full flex-1 resize-none rounded-b-2xl bg-white p-4 font-mono text-base leading-relaxed outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-200"
      />
    </section>
  );
}

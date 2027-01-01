"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Figure } from "@/components/figures/Figure";
import { Markdown } from "@/components/Markdown";
import { ScratchPad } from "@/components/ScratchPad";
import { SpeakButton } from "@/components/speech/SpeakButton";
import { prime, say, stop } from "@/lib/speech/device";
import { exampleLines } from "@/lib/speech/say";
import type { WorkedExample } from "@/lib/session/teach";

/**
 * "Teach me" pop-up: a similar problem solved step by step, all steps shown.
 * It opens at once and fills in as the example is written, so `example` may
 * be partly empty while `writing` is true. He can ask the tutor about the
 * example or about one step. Stays mounted while closed so his questions are
 * kept if he reopens it. He can drag it by its heading to see the page
 * underneath; it never leaves the page.
 */
type Line = { role: "student" | "tutor"; content: string };
type Props = {
  example: WorkedExample;
  /** The example is still being written. */
  writing: boolean;
  /** A first try was dropped and it is being written again. */
  again: boolean;
  /** Why it could not be written, if it could not. */
  failed: string | null;
  onRetry: () => void;
  sessionId: string;
  scratch: string;
  onScratchChange: (value: string) => void;
  open: boolean;
  onClose: () => void;
};

const arriving = "motion-safe:animate-[teach-in_0.3s_ease-out]";

export function TeachModal({ example, writing, again, failed, onRetry, sessionId, scratch, onScratchChange, open, onClose }: Props) {
  const [showNotes, setShowNotes] = useState(false); // On small screens the pad takes the place of the chat controls.
  const [askStep, setAskStep] = useState<number | null>(null); // the step he is asking about (1 = the first)
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const moved = useRef({ x: 0, y: 0 }); // how far he has dragged it from its usual place
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const justDragged = useRef(false);
  const read = useRef(0); // how many lines of the example have been given to the voice
  const total = example.steps.length;
  const ready = !writing && !failed;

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

  // Closing the pop-up stops the voice.
  useEffect(() => {
    if (open) return stop;
  }, [open]);

  // On Speak, the example is read aloud as it is written: each part once, in the order shown. Reopening does not read it again.
  useEffect(() => {
    if (!open || failed) return;
    const lines = exampleLines(example, !writing);
    let last = lines.length - 1;
    while (last >= 0 && !lines[last]) last--;
    if (last + 1 < read.current) {
      // the first try was dropped and the example is being written again
      stop();
      read.current = 0;
    }
    for (; read.current <= last; read.current++) say(lines[read.current]);
  }, [open, failed, writing, example]);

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

  // Follow his own questions, but not the example as it arrives: he is reading that from the top.
  useEffect(() => {
    if (lines.length > 0) tailRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [lines.length, asking]);

  async function ask(text: string) {
    const message = text.trim();
    if (!message || asking || !ready) return;
    stop();
    prime();
    const history = lines.slice(-12);
    setDraft("");
    setProblem(null);
    setLines((l) => [...l, { role: "student", content: message }]);
    setAsking(true);
    try {
      const res = await fetch("/api/student/teach/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, message, step: askStep ?? undefined, history }),
      });
      const j = (await res.json().catch(() => null)) as { reply?: string; error?: string } | null;
      if (!res.ok || !j?.reply) throw new Error(j?.error ?? "Something went wrong. Try again.");
      setLines((l) => [...l, { role: "tutor", content: j.reply! }]);
      say(j.reply);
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
      <div ref={boxRef} role="dialog" aria-modal="true" aria-labelledby="teach-title" tabIndex={-1} className="flex h-[min(92dvh,46rem)] w-full max-w-2xl flex-col rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl md:grid md:max-w-6xl md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:grid-rows-[auto_minmax(0,1fr)_auto_auto]">
        <div className="flex cursor-grab touch-none select-none items-center gap-2 border-b border-stone-200 px-3 py-3 active:cursor-grabbing md:col-span-2 md:items-start md:gap-3 md:px-5 md:py-4"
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
            <h2 id="teach-title" className="text-lg font-bold">Teach me<span className="hidden sm:inline">: a similar problem</span></h2>
            <p className="hidden text-sm text-stone-600 md:[@media(min-height:30rem)]:block">This is a different problem of the same kind, worked out step by step. Your own question is still waiting for you.</p>
          </div>
          <button type="button" aria-expanded={showNotes} aria-controls="teach-notes" onClick={() => setShowNotes(!showNotes)}
            className="rounded-lg border border-indigo-300 bg-indigo-50 px-2 py-1 text-sm font-medium text-indigo-900 md:hidden">
            {showNotes ? "Hide pad" : "Scratch pad"}
          </button>
          <SpeakButton />
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg border border-stone-300 px-2.5 py-1 text-lg leading-none">×</button>
        </div>

        <div id="teach-notes" className={`order-last h-[clamp(12rem,43dvh,20rem)] shrink-0 p-2 md:order-none md:row-span-3 md:h-auto md:min-h-0 md:p-4 md:pr-0 ${showNotes ? "block" : "hidden md:block"}`}>
          <ScratchPad compact value={scratch} onChange={onScratchChange} className="h-full" />
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-busy={writing}>
          {failed ? (
            <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
              <p>{failed}</p>
              <button type="button" onClick={onRetry} className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-medium">Try again</button>
            </div>
          ) : (
            <div className="rounded-xl bg-indigo-50 p-4 ring-1 ring-indigo-200">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-indigo-800">Example problem</p>
              {example.problem.trim() ? (
                <Markdown className={`text-lg leading-relaxed ${arriving}`}>{example.problem}</Markdown>
              ) : (
                <p className="animate-pulse text-stone-600">{again ? "Writing a better example…" : "Writing an example…"}</p>
              )}
              {example.figures?.map((spec) => (
                <div key={spec.kind} className={`mt-3 flex justify-center rounded-lg bg-white p-2 ${arriving}`}>
                  <Figure spec={spec} />
                </div>
              ))}
            </div>
          )}

          <ol className="space-y-3">
            {example.steps.map((s, i) => (
              <li key={i} className={`rounded-xl border p-4 ${arriving} ${askStep === i + 1 ? "border-indigo-400 ring-2 ring-indigo-200" : "border-stone-200"}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Step {i + 1}{ready && ` of ${total}`}</p>
                  {ready && (
                    <button type="button" onClick={() => {
                      setAskStep(i + 1);
                      // Reveal the input before focusing it in this tap, so the mobile keyboard opens.
                      if (showNotes) flushSync(() => setShowNotes(false));
                      inputRef.current?.focus();
                    }} className="text-sm text-indigo-700 underline">Ask about this step</button>
                  )}
                </div>
                {s.ask.trim() && <Markdown className={`mt-1 text-sm italic text-stone-600 ${arriving}`}>{s.ask}</Markdown>}
                {s.work.trim() && <Markdown className={`mt-2 leading-relaxed ${arriving}`}>{s.work}</Markdown>}
                {s.why.trim() && <Markdown className={`mt-2 rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-800 ${arriving}`}>{`**Why:** ${s.why}`}</Markdown>}
              </li>
            ))}
          </ol>

          {example.takeaway.trim() && (
            <div className={`rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200 ${arriving}`}>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-800">The idea to take with you</p>
              <Markdown>{example.takeaway}</Markdown>
            </div>
          )}

          {writing && example.problem.trim() && <p className="animate-pulse text-sm text-stone-500">Still writing…</p>}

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

        <div className={`border-t border-stone-200 px-5 pt-3 ${showNotes ? "hidden md:block" : ""}`}>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(draft); }}>
            <label htmlFor="teach-ask" className="sr-only">Ask the tutor about this example</label>
            <input ref={inputRef} id="teach-ask" value={draft} maxLength={600} onChange={(e) => setDraft(e.target.value)} disabled={asking || !ready}
              placeholder={writing ? "You can ask once the example is written…" : askStep ? `Ask about step ${askStep}…` : "Ask about this example…"}
              className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200 disabled:bg-stone-50" />
            <button disabled={asking || !ready || !draft.trim()} className="rounded-xl bg-stone-800 px-4 py-2.5 font-semibold text-white disabled:opacity-40">Ask</button>
          </form>
          {ready && askStep !== null && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setAskStep(null)} aria-label={`Stop asking about step ${askStep}`} className="rounded-full bg-indigo-100 px-3 py-1 text-sm font-medium text-indigo-900">Step {askStep} ×</button>
              {["Why did we do that?", "Can you explain this step another way?"].map((t) => (
                <button key={t} type="button" disabled={asking} onClick={() => void ask(`About step ${askStep}: ${t}`)} className="rounded-full border border-stone-300 px-3 py-1 text-sm text-stone-700 disabled:opacity-50">{t}</button>
              ))}
            </div>
          )}
        </div>

        <div className={`shrink-0 items-center gap-3 px-5 py-3 ${showNotes ? "hidden md:flex" : "flex"}`}>
          {ready && <button type="button" onClick={onClose} className="ml-auto rounded-xl bg-emerald-600 px-4 py-2.5 font-semibold text-white">Now try my question →</button>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

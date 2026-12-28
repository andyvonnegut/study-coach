"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { MAX_LESSONS, sizeFor } from "@/lib/practice/size";
import { createPractice, pickForMe, unassignPractice } from "./actions";

export type PanelLesson = { id: string; title: string; when: string };
export type PanelClass = { id: string; name: string; chapters: { title: string | null; lessons: PanelLesson[] }[] };
export type PanelAssigned = { id: string; title: string; href: string; line: string; done: boolean };

const box = "h-4 w-4 shrink-0 accent-indigo-600";
const primary = "inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:bg-stone-300";
const quiet = "inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Beside the curriculum: tick the lessons to practise, or say what is wanted
 * and have them ticked, then Create Practice. Nothing is written until the
 * due date is confirmed.
 */
export function AssignPanel({ classes, classId, today, tomorrow, assigned }: {
  classes: PanelClass[];
  /** The class the page is showing, when it shows one. */
  classId: string | null;
  today: string;
  tomorrow: string;
  assigned: PanelAssigned[];
}) {
  const [shown, setShown] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [open, setOpen] = useState<Set<string>>(() => new Set(classes.length === 1 ? [classes[0].id] : []));
  const [text, setText] = useState("");
  const [reply, setReply] = useState<{ text: string; bad?: boolean } | null>(null);
  const [due, setDue] = useState(tomorrow);
  const [problems, setProblems] = useState<string[]>([]);
  const [picking, startPick] = useTransition();
  const [creating, startCreate] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);

  // On a wide screen the panel is as tall as the window below wherever it sits
  // and scrolls inside itself, so Create Practice is in view before and after
  // the page is scrolled.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const fit = () => el.style.setProperty("--panel-top", `${Math.max(16, Math.round(el.getBoundingClientRect().top))}px`);
    fit();
    window.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, []);

  const toggle = (ids: string[], on: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });
  const idsOf = (c: PanelClass) => c.chapters.flatMap((ch) => ch.lessons.map((l) => l.id));
  /** What would be made: one set for each class with something ticked. */
  const sets = classes.map((c) => ({ c, n: idsOf(c).filter((id) => picked.has(id)).length })).filter((s) => s.n > 0);
  const tooMany = sets.find((s) => s.n > MAX_LESSONS);

  function pick() {
    setReply(null);
    startPick(async () => {
      try {
        const out = await pickForMe(text, classId);
        if ("error" in out) return setReply({ text: out.error, bad: true });
        const found = new Set(out.ids);
        setPicked(found);
        setOpen((before) => new Set([...before, ...classes.filter((c) => idsOf(c).some((id) => found.has(id))).map((c) => c.id)]));
        setReply({ text: out.reply });
      } catch {
        setReply({ text: "That could not be sent. Try again.", bad: true });
      }
    });
  }

  function create() {
    setProblems([]);
    startCreate(async () => {
      try {
        const out = await createPractice([...picked], due);
        if (out.problems.length) return setProblems(out.problems);
        dialog.current?.close();
        setPicked(new Set());
        setText("");
        setReply({ text: `${out.made === 1 ? "Practice" : `${out.made} practice sets`} assigned. It takes about 5 minutes to write.` });
      } catch {
        setProblems(["Practice could not be created. Try again."]);
      }
    });
  }

  return (
    <section ref={panel} aria-labelledby="assign-title" className="rounded-2xl bg-white shadow-sm ring-1 ring-stone-200 lg:max-h-[calc(100dvh-var(--panel-top,11.5rem)-1rem)] lg:overflow-y-auto">
      <div className="flex items-center justify-between gap-2 px-4 pt-4">
        <h2 id="assign-title" className="text-base font-semibold text-stone-900">Assign practice</h2>
        <button type="button" onClick={() => setShown(!shown)} aria-expanded={shown} className="text-sm font-medium text-indigo-700 underline lg:hidden">{shown ? "Hide" : "Choose lessons"}</button>
      </div>

      <div className={`${shown ? "" : "hidden lg:block"}`}>
        <div className="space-y-2 px-4 pt-3">
          <label htmlFor="assign-ask" className="block text-sm text-stone-600">Say what to practise, or tick lessons below.</label>
          <textarea id="assign-ask" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Everything on fractions since the last test"
            className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
          <button type="button" onClick={pick} disabled={picking || !text.trim() || classes.length === 0} className={`${quiet} w-full py-2`}>{picking ? "Picking…" : "Pick for me"}</button>
          <p aria-live="polite" className={`min-h-5 text-sm ${reply?.bad ? "text-red-700" : "text-stone-700"}`}>{reply?.text}</p>
        </div>

        <div className="space-y-2 px-4 pb-3">
          {classes.length === 0 && <p className="text-sm text-stone-500">Nothing to tick here: the class is switched off for practice, or its posts have not been summarized yet.</p>}
          {classes.map((c) => {
            const n = idsOf(c).filter((id) => picked.has(id)).length;
            return (
              <details key={c.id} open={open.has(c.id)} className="border-t border-stone-200 pt-2"
                onToggle={(e) => {
                  const now = e.currentTarget.open;
                  setOpen((before) => {
                    if (before.has(c.id) === now) return before;
                    const next = new Set(before);
                    if (now) next.add(c.id); else next.delete(c.id);
                    return next;
                  });
                }}>
                <summary className="cursor-pointer text-sm font-semibold text-stone-900">{c.name}{n > 0 && <span className="font-normal text-indigo-700"> · {n} ticked</span>}</summary>
                <div className="mt-2 space-y-3">
                  {c.chapters.map((chapter) => {
                    const ids = chapter.lessons.map((l) => l.id);
                    return (
                      <fieldset key={chapter.title ?? ""}>
                        <legend className="text-sm font-medium text-stone-800">
                          <label className="inline-flex items-start gap-2">
                            <input type="checkbox" className={`${box} mt-0.5`} checked={ids.every((id) => picked.has(id))} onChange={(e) => toggle(ids, e.target.checked)} />
                            <span>{chapter.title ?? "No chapter"} <span className="font-normal text-stone-500">· {ids.length}</span></span>
                          </label>
                        </legend>
                        <ul className="mt-1 space-y-1 pl-6">
                          {chapter.lessons.map((l) => (
                            <li key={l.id}>
                              <label className="flex items-start gap-2 text-sm text-stone-700">
                                <input type="checkbox" className={`${box} mt-0.5`} checked={picked.has(l.id)} onChange={(e) => toggle([l.id], e.target.checked)} />
                                <span>{l.title} <span className="text-stone-500">· {l.when}</span></span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </fieldset>
                    );
                  })}
                </div>
              </details>
            );
          })}
        </div>

        <div className="sticky bottom-0 rounded-b-2xl border-t border-stone-200 bg-white px-4 py-3">
          <div className="mb-2 text-sm text-stone-700" aria-live="polite">
            {sets.length === 0 ? <p className="text-stone-500">Nothing ticked yet.</p> : sets.map(({ c, n }) => (
              <p key={c.id}>{classes.length > 1 && <span className="font-medium">{c.name}: </span>}{n > MAX_LESSONS ? `${n} lessons is more than ${MAX_LESSONS}. Untick some.` : `${plural(n, "lesson")}, about ${sizeFor(n).size} questions`}</p>
            ))}
          </div>
          <button type="button" disabled={sets.length === 0 || Boolean(tooMany)} className={`${primary} w-full`}
            onClick={() => {
              setProblems([]);
              setDue((d) => (d < today ? tomorrow : d));
              dialog.current?.showModal();
            }}>
            Create Practice
          </button>
        </div>
      </div>

      {assigned.length > 0 && (
        <div className="border-t border-stone-200 px-4 py-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Assigned</h3>
          <ul className="mt-1 divide-y divide-stone-100">
            {assigned.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <a href={a.href} className="font-medium text-indigo-700 underline">{a.title}</a>
                  <p className={a.done ? "text-emerald-800" : "text-stone-600"}>{a.line}</p>
                </div>
                {!a.done && (
                  <form action={unassignPractice}>
                    <input type="hidden" name="id" value={a.id} />
                    <button className="shrink-0 text-xs text-stone-500 underline hover:text-stone-800">Unassign</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <dialog ref={dialog} aria-labelledby="confirm-title" className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl bg-white p-5 text-stone-900 shadow-xl backdrop:bg-stone-900/40">
        <h2 id="confirm-title" className="text-lg font-semibold">Create this practice?</h2>
        <ul className="mt-3 space-y-1 text-sm">
          {sets.map(({ c, n }) => <li key={c.id}><span className="font-medium">{c.name}</span> · {plural(n, "lesson")}, about {sizeFor(n).size} questions</li>)}
        </ul>
        <label htmlFor="assign-due" className="mt-4 block text-sm font-medium text-stone-700">Due</label>
        <input id="assign-due" type="date" value={due} min={today} onChange={(e) => setDue(e.target.value)}
          className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
        <p className="mt-3 text-sm text-stone-600">It takes about 5 minutes to write and check, then it is under Practice for your student. Lessons that already have a set that is not finished are assigned as that set.</p>
        {problems.map((p) => <p key={p} role="alert" className="mt-2 text-sm text-red-700">{p}</p>)}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={quiet} disabled={creating} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className={primary} disabled={creating || !due || due < today || sets.length === 0} onClick={create}>{creating ? "Creating…" : "Create practice"}</button>
        </div>
      </dialog>
    </section>
  );
}

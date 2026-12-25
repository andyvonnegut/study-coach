"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { MAX_LESSONS, sizeFor } from "@/lib/practice/size";

export type PickGroup = { topic: string | null; items: { id: string; title: string; when: string }[] };

function Submit({ count, capped }: { count: number; capped: boolean }) {
  const { pending } = useFormStatus();
  const off = pending || capped || count === 0 || count > MAX_LESSONS;
  return (
    <button type="submit" disabled={off} className={`inline-flex rounded-xl px-5 py-3 text-base font-semibold text-white ${off ? "bg-stone-400" : "bg-indigo-600 hover:bg-indigo-700"}`}>
      {pending ? "Starting…" : count <= 1 ? "Make practice" : "Make this review"}
    </button>
  );
}

/** Tick the lessons a review should cover. Units can be ticked whole; the size follows the number of lessons. */
export function ReviewPicker({ groups, chosen, action, back, capped }: { groups: PickGroup[]; chosen: string[]; action: (form: FormData) => void | Promise<void>; back: string; capped: boolean }) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set(chosen));
  const toggle = (ids: string[], on: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });
  const count = picked.size;
  const size = sizeFor(count);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="back" value={back} />
      {[...picked].map((id) => <input key={id} type="hidden" name="lesson" value={id} />)}
      {groups.map((g) => {
        const ids = g.items.map((i) => i.id);
        const all = ids.every((id) => picked.has(id));
        return (
          <fieldset key={g.topic ?? ""} className="rounded-xl border border-stone-200 bg-white p-3">
            <legend className="px-1 text-sm font-semibold">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={all} onChange={(e) => toggle(ids, e.target.checked)} className="h-4 w-4" />
                {g.topic ?? "No unit"} <span className="font-normal text-stone-500">· {ids.length}</span>
              </label>
            </legend>
            <ul className="mt-1 space-y-1">
              {g.items.map((i) => (
                <li key={i.id}>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={picked.has(i.id)} onChange={(e) => toggle([i.id], e.target.checked)} className="mt-0.5 h-4 w-4" />
                    <span>{i.title} <span className="text-stone-500">· {i.when}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        );
      })}
      <div className="sticky bottom-0 -mx-4 border-t border-stone-200 bg-stone-50 px-4 py-3">
        <p className="mb-2 text-sm text-stone-700" aria-live="polite">
          {count === 0 ? "Tick the lessons to practise." : count > MAX_LESSONS ? `That is more than ${MAX_LESSONS} lessons. Untick some.` : `${count} ${count === 1 ? "lesson" : "lessons"}: about ${size.size} questions. It takes about ${size.parts === 1 ? "5 to 10" : "10 to 15"} minutes to write.`}
        </p>
        <Submit count={count} capped={capped} />
      </div>
    </form>
  );
}

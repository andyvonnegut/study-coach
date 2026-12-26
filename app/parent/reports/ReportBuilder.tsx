"use client";

import { useState } from "react";
import { ReportView, type ReportProps, type Details } from "@/components/ReportView";
import { prettyDate } from "@/lib/dates";
import { PrintButton } from "./PrintButton";

export function ReportBuilder(props: ReportProps) {
  const items = props.report?.items ?? [];
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<Record<string, Details>>({});
  const count = Object.keys(selected).length;
  function choose(key: string, details?: Details) {
    setSelected((prev) => {
      const updated = { ...prev };
      if (details) updated[key] = details;
      else delete updated[key];
      return updated;
    });
  }
  return (
    <>
      <section aria-label="Print options" className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 text-sm print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Print preview</h2>
            <p role="status" className="mt-1 text-stone-600">{count ? `Summary and ${count} selected ${count === 1 ? "example" : "examples"} on extra pages` : "Summary only"}</p>
          </div>
          <PrintButton />
        </div>
        {items.length > 0 && (
          <>
            <p className="text-stone-600">Review the report below before printing. Adding a problem includes its question and answers. Choose any extra details separately.</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <button type="button" aria-expanded={expanded} aria-controls="examples" onClick={() => setExpanded(!expanded)} className="rounded-lg border border-indigo-200 px-3 py-2 font-semibold text-indigo-700 hover:bg-indigo-50">
                {expanded ? "Hide choices" : "Choose examples"}
              </button>
              {count > 0 && <button type="button" onClick={() => setSelected({})} className="py-2 text-indigo-700 underline">Clear all</button>}
              {expanded && <a className="py-2 text-indigo-700 underline" href="#report-preview">View preview ↓</a>}
            </div>
            <div id="examples" hidden={!expanded} className="divide-y divide-stone-200 border-t border-stone-200">
              {expanded && items.map((item) => {
                const key = item.anchor;
                const choice = selected[key];
                const option = (field: keyof Details, title: string) => (
                  <label className="flex cursor-pointer items-center gap-2 py-2">
                    <input type="checkbox" className="size-4 shrink-0 accent-indigo-600" checked={!!choice[field]} onChange={(e) => choose(key, { ...choice, [field]: e.target.checked })} />
                    {title}
                  </label>
                );
                return (
                  <fieldset key={key} className="min-w-0 py-2">
                    <legend className="sr-only">Problem {item.number}</legend>
                    <label className="flex cursor-pointer items-start gap-3 py-2">
                      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-indigo-600" checked={!!choice} onChange={(e) => choose(key, e.target.checked ? {} : undefined)} />
                      <span>
                        <span className="block font-medium">Problem {item.number} · {prettyDate(item.day)} · {item.skill ?? item.set_title}</span>
                        <span className="line-clamp-2 text-stone-600">{item.question.prompt}</span>
                      </span>
                    </label>
                    {choice && (
                      <div className="flex flex-wrap items-center gap-x-5 pl-7">
                        {item.attempts.some((a) => a.scratch) && option("scratch", "Scratch work")}
                        {item.tutor_chat.length > 0 && option("tutor", "Tutor conversation")}
                        {item.teach_example && option("lesson", "Worked lesson")}
                        {item.teach_chat.length > 0 && option("lessonChat", "Lesson conversation")}
                        <a className="py-2 text-indigo-700 underline" href={`#${key}`}>Preview problem {item.number}</a>
                      </div>
                    )}
                  </fieldset>
                );
              })}
            </div>
          </>
        )}
      </section>
      <ReportView {...props} selected={selected} />
    </>
  );
}

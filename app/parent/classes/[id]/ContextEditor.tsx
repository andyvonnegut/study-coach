"use client";

import { useState, useTransition } from "react";
import { btnPrimary, input, label } from "@/components/ui";
import type { ContextDoc } from "@/lib/types";
import { saveContext } from "../../actions";

type ListKey = "topics_covered" | "skills" | "teacher_question_styles" | "student_strengths" | "recurring_mistakes" | "notes";
const LISTS: { key: ListKey; title: string }[] = [
  { key: "topics_covered", title: "Topics covered" },
  { key: "skills", title: "Skills" },
  { key: "teacher_question_styles", title: "How the teacher asks questions" },
  { key: "student_strengths", title: "Strengths" },
  { key: "recurring_mistakes", title: "Recurring mistakes" },
  { key: "notes", title: "Other notes" },
];

function ListField({ title, items, pinned, onChange, onTogglePin }: { title: string; items: string[]; pinned: string[]; onChange: (v: string[]) => void; onTogglePin: (item: string) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className={label}>{title}</legend>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li key={i} className="flex gap-1.5">
            <input aria-label={`${title} ${i + 1}`} value={item} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} className={`${input} min-w-0`} />
            <button type="button" aria-pressed={pinned.includes(item)} title={pinned.includes(item) ? "Unpin" : "Pin: never changed automatically"} onClick={() => onTogglePin(item)}
              className={`shrink-0 rounded-lg border px-2.5 text-sm ${pinned.includes(item) ? "border-indigo-600 bg-indigo-50 text-indigo-800" : "border-stone-300 text-stone-600"}`}>
              {pinned.includes(item) ? "Pinned" : "Pin"}
            </button>
            <button type="button" aria-label={`Remove ${item || "item"}`} onClick={() => onChange(items.filter((_, j) => j !== i))} className="shrink-0 rounded-lg border border-stone-300 px-2.5 text-stone-600">×</button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => onChange([...items, ""])} className="mt-1.5 text-sm text-indigo-700 underline">Add</button>
    </fieldset>
  );
}

export function ContextEditor({ classId, initialDoc, initialPinned }: { classId: string; initialDoc: ContextDoc; initialPinned: string[] }) {
  const [doc, setDoc] = useState(initialDoc);
  const [pinned, setPinned] = useState(initialPinned);
  const [newPin, setNewPin] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, start] = useTransition();

  const togglePin = (item: string) => {
    const t = item.trim();
    if (!t) return;
    setPinned((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));
  };

  function save() {
    const clean = (a: string[]) => a.map((s) => s.trim()).filter(Boolean);
    const cleaned: ContextDoc = {
      ...doc,
      current_unit: doc.current_unit?.trim() || null,
      textbook: doc.textbook?.trim() || null,
      topics_covered: clean(doc.topics_covered),
      skills: clean(doc.skills),
      teacher_question_styles: clean(doc.teacher_question_styles),
      student_strengths: clean(doc.student_strengths),
      recurring_mistakes: clean(doc.recurring_mistakes),
      notes: clean(doc.notes),
      upcoming_assessments: doc.upcoming_assessments.filter((a) => a.title.trim()).map((a) => ({ title: a.title.trim(), date: a.date || null })),
    };
    start(async () => {
      const r = await saveContext({ class_id: classId, doc: cleaned, pinned: clean(pinned), note });
      setResult(r);
      if (r?.ok) setNote("");
    });
  }

  return (
    <div className="space-y-5">
      <fieldset className="min-w-0">
        <legend className={label}>Pinned facts</legend>
        <p className="mb-2 text-sm text-stone-600">Pinned facts are always kept exactly as written when the context is updated automatically.</p>
        <ul className="space-y-1.5">
          {pinned.map((p) => (
            <li key={p} className="flex items-center justify-between gap-2 rounded-lg bg-indigo-50 px-3 py-2 text-sm">
              <span>{p}</span>
              <button type="button" onClick={() => togglePin(p)} className="shrink-0 text-indigo-800 underline">Unpin</button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2">
          <input aria-label="New pinned fact" value={newPin} onChange={(e) => setNewPin(e.target.value)} placeholder="e.g. Tests are always on Fridays" className={`${input} min-w-0`} />
          <button type="button" onClick={() => { togglePin(newPin); setNewPin(""); }} className="shrink-0 rounded-lg border border-stone-300 px-3 text-sm font-medium">Pin</button>
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={label} htmlFor="unit">Current unit</label>
          <input id="unit" value={doc.current_unit ?? ""} onChange={(e) => setDoc({ ...doc, current_unit: e.target.value })} className={`${input} min-w-0`} />
        </div>
        <div>
          <label className={label} htmlFor="book">Textbook</label>
          <input id="book" value={doc.textbook ?? ""} onChange={(e) => setDoc({ ...doc, textbook: e.target.value })} className={`${input} min-w-0`} />
        </div>
      </div>

      {LISTS.map(({ key, title }) => (
        <ListField key={key} title={title} items={doc[key]} pinned={pinned} onTogglePin={togglePin} onChange={(v) => setDoc({ ...doc, [key]: v })} />
      ))}

      <fieldset className="min-w-0">
        <legend className={label}>Upcoming quizzes and tests</legend>
        <ul className="space-y-1.5">
          {doc.upcoming_assessments.map((a, i) => (
            <li key={i} className="grid grid-cols-[1fr_auto] gap-1.5 sm:grid-cols-[1fr_11rem_auto]">
              <input aria-label={`Assessment ${i + 1} title`} value={a.title} onChange={(e) => setDoc({ ...doc, upcoming_assessments: doc.upcoming_assessments.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} className={`${input} col-span-2 min-w-0 sm:col-span-1`} />
              <input aria-label={`Assessment ${i + 1} date`} type="date" value={a.date ?? ""} onChange={(e) => setDoc({ ...doc, upcoming_assessments: doc.upcoming_assessments.map((x, j) => (j === i ? { ...x, date: e.target.value || null } : x)) })} className={`${input} min-w-0 max-w-44`} />
              <button type="button" aria-label="Remove assessment" onClick={() => setDoc({ ...doc, upcoming_assessments: doc.upcoming_assessments.filter((_, j) => j !== i) })} className="shrink-0 rounded-lg border border-stone-300 px-2.5 text-stone-600">×</button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setDoc({ ...doc, upcoming_assessments: [...doc.upcoming_assessments, { title: "", date: null }] })} className="mt-1.5 text-sm text-indigo-700 underline">Add</button>
      </fieldset>

      <div>
        <label className={label} htmlFor="note">What changed (optional, shown in the history)</label>
        <input id="note" value={note} onChange={(e) => setNote(e.target.value)} className={`${input} min-w-0`} />
      </div>
      <button type="button" onClick={save} disabled={saving} className={btnPrimary}>{saving ? "Saving…" : "Save as a new version"}</button>
      {result && <p role="status" className={`text-sm ${result.ok ? "text-emerald-700" : "text-red-700"}`}>{result.message}</p>}
    </div>
  );
}

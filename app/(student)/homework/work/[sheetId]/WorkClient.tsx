"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { WorkFeedback } from "@/components/coach/Feedback";
import { Markdown } from "@/components/Markdown";
import { btnPrimary, btnSecondary, Card, H2, input } from "@/components/ui";
import type { WorkFeedbackRow } from "@/lib/coach/schema";
import { tickHomework } from "../../actions";

export type WorkQuestion = {
  id: string;
  label: string;
  prompt: string;
  kind: "short_answer" | "paragraph" | "multiple_choice" | "fill_in" | "other";
  options: string[];
  inDocOnly: boolean;
  answer: string;
  checksLeft: number;
  feedback: WorkFeedbackRow | null;
};

type Props = {
  sheet: { id: string; title: string; instructions: string; passage: string; docUrl: string };
  questions: WorkQuestion[];
  whole: { feedback: WorkFeedbackRow | null; checksLeft: number };
  meta: { className: string; due: string | null; classroomUrl: string | null; grade: number | null };
  tick: { id: string; ticked: boolean } | null;
};

type Saved = "saving" | "saved" | "failed";
type CheckReply = { feedback?: WorkFeedbackRow; checksLeft?: number; repeated?: boolean; error?: string };

async function post(path: string, body: unknown): Promise<{ ok: boolean; json: CheckReply | null }> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, json: (await res.json().catch(() => null)) as CheckReply | null };
}

/** Whether what is in the box still matches what the feedback was written about. */
const changedSince = (answer: string, fb: WorkFeedbackRow | null, checkedText: string | undefined) => Boolean(fb) && checkedText !== undefined && checkedText !== answer;

export function WorkClient({ sheet, questions, whole, meta, tick }: Props) {
  const answerable = questions.filter((q) => !q.inDocOnly);
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(answerable.map((q) => [q.id, q.answer])));
  const [saved, setSaved] = useState<Record<string, Saved>>({});
  const [feedback, setFeedback] = useState<Record<string, WorkFeedbackRow | null>>(() => Object.fromEntries(answerable.map((q) => [q.id, q.feedback])));
  // the text each piece of feedback was written about, when it was written in this visit
  const [checked, setChecked] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<Record<string, number>>(() => Object.fromEntries(answerable.map((q) => [q.id, q.checksLeft])));
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(whole);
  const [copied, setCopied] = useState<string | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const onServer = useRef<Record<string, string>>(Object.fromEntries(answerable.map((q) => [q.id, q.answer])));

  const save = useCallback(async (id: string, text: string): Promise<boolean> => {
    clearTimeout(timers.current[id]);
    if (onServer.current[id] === text) return true;
    setSaved((s) => ({ ...s, [id]: "saving" }));
    try {
      const r = await post("/api/student/homework/answer", { question_id: id, text });
      if (!r.ok) throw new Error(r.json?.error ?? "not saved");
      onServer.current[id] = text;
      setSaved((s) => ({ ...s, [id]: "saved" }));
      return true;
    } catch {
      setSaved((s) => ({ ...s, [id]: "failed" }));
      return false;
    }
  }, []);

  const type = (id: string, text: string) => {
    setAnswers((a) => ({ ...a, [id]: text }));
    clearTimeout(timers.current[id]);
    timers.current[id] = setTimeout(() => void save(id, text), 900);
  };

  const check = async (id: string) => {
    const text = answers[id] ?? "";
    clearTimeout(timers.current[id]);
    setBusy(id);
    setProblem((p) => ({ ...p, [id]: "" }));
    try {
      const r = await post("/api/student/homework/check", { question_id: id, text });
      if (!r.ok || !r.json?.feedback) throw new Error(r.json?.error ?? "Something went wrong. Try again.");
      onServer.current[id] = text;
      setSaved((s) => ({ ...s, [id]: "saved" }));
      setFeedback((f) => ({ ...f, [id]: r.json!.feedback! }));
      setChecked((c) => ({ ...c, [id]: text }));
      setLeft((l) => ({ ...l, [id]: r.json!.checksLeft ?? l[id] }));
    } catch (e) {
      setProblem((p) => ({ ...p, [id]: e instanceof Error ? e.message : "Something went wrong. Try again." }));
    } finally {
      setBusy(null);
    }
  };

  const checkAll = async () => {
    setBusy("all");
    setProblem((p) => ({ ...p, all: "" }));
    try {
      // everything typed must be saved before the whole worksheet is read
      const results = await Promise.all(answerable.map((q) => save(q.id, answers[q.id] ?? "")));
      if (results.includes(false)) throw new Error("Some answers could not be saved. Check your connection and try again.");
      const r = await post("/api/student/homework/check", { sheet_id: sheet.id });
      if (!r.ok || !r.json?.feedback) throw new Error(r.json?.error ?? "Something went wrong. Try again.");
      setAll({ feedback: r.json.feedback, checksLeft: r.json.checksLeft ?? all.checksLeft });
    } catch (e) {
      setProblem((p) => ({ ...p, all: e instanceof Error ? e.message : "Something went wrong. Try again." }));
    } finally {
      setBusy(null);
    }
  };

  const copy = async (id: string) => {
    try {
      await navigator.clipboard.writeText(answers[id] ?? "");
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
    } catch {
      setProblem((p) => ({ ...p, [id]: "Copying didn't work here. Select the text in the box and copy it." }));
    }
  };

  const done = answerable.filter((q) => (answers[q.id] ?? "").trim()).length;
  const name = (q: WorkQuestion) => (q.label ? `Question ${q.label}` : "Question");

  return (
    <div className="space-y-5">
      <div>
        <Link href="/homework" className="text-sm text-indigo-700 underline">Back to homework</Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{sheet.title}</h1>
        <p className="text-sm text-stone-500">{[meta.className, meta.due, `${done} of ${answerable.length} answered`].filter(Boolean).join(" · ")}</p>
      </div>

      <Card>
        <p className="text-sm text-stone-700">
          Type each answer here. <span className="font-medium">Check</span> tells you what to improve{meta.grade ? ` for grade ${meta.grade} work` : ""}; it never gives you the answer or the words. When you are happy, copy your answers into <a href={sheet.docUrl} target="_blank" rel="noreferrer" className="text-indigo-700 underline">your document</a> and turn it in.
        </p>
        {sheet.instructions && (
          <div className="mt-3">
            <p className="text-sm font-semibold text-stone-900">Directions</p>
            <Markdown className="text-sm text-stone-800">{sheet.instructions}</Markdown>
          </div>
        )}
        {sheet.passage && (
          <details className="mt-3" open={sheet.passage.length < 1500}>
            <summary className="cursor-pointer text-sm font-semibold text-stone-900">Text the questions are about</summary>
            <div className="mt-1 max-h-96 overflow-y-auto rounded-lg bg-stone-50 p-3"><Markdown className="text-sm text-stone-800">{sheet.passage}</Markdown></div>
          </details>
        )}
      </Card>

      {questions.map((q) => {
        if (q.inDocOnly) {
          return (
            <Card key={q.id}>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">{name(q)}</p>
              <Markdown className="mt-1 font-medium">{q.prompt}</Markdown>
              <p className="mt-2 text-sm text-stone-600">This one needs the document itself (a drawing, table or diagram). Do it in <a href={sheet.docUrl} target="_blank" rel="noreferrer" className="text-indigo-700 underline">your document</a>.</p>
            </Card>
          );
        }
        const text = answers[q.id] ?? "";
        const fb = feedback[q.id];
        const stale = changedSince(text, fb, checked[q.id]);
        return (
          <Card key={q.id}>
            <label htmlFor={`a-${q.id}`} className="block">
              <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">{name(q)}</span>
              <Markdown className="mt-1 font-medium">{q.prompt}</Markdown>
            </label>
            {q.kind === "multiple_choice" && q.options.length > 0 ? (
              <div className="mt-2 space-y-1.5">
                {q.options.map((o) => (
                  <label key={o} className="flex items-start gap-2 text-sm">
                    <input type="radio" name={`a-${q.id}`} checked={text === o} onChange={() => { setAnswers((a) => ({ ...a, [q.id]: o })); void save(q.id, o); }} className="mt-1 h-4 w-4 accent-indigo-600" />
                    <span>{o}</span>
                  </label>
                ))}
              </div>
            ) : (
              <textarea id={`a-${q.id}`} value={text} onChange={(e) => type(q.id, e.target.value)} onBlur={() => void save(q.id, text)} rows={q.kind === "paragraph" ? 7 : 3} maxLength={8000} placeholder="Your answer" className={`${input} mt-2`} />
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => void check(q.id)} disabled={busy !== null || !text.trim() || (left[q.id] ?? 0) <= 0} className={btnSecondary}>
                {busy === q.id ? "Reading your answer…" : fb ? "Check again" : "Check this answer"}
              </button>
              <span className="text-xs text-stone-500" aria-live="polite">
                {saved[q.id] === "saving" ? "Saving…" : saved[q.id] === "failed" ? "Not saved. Check your connection." : saved[q.id] === "saved" ? "Saved" : ""}
                {(left[q.id] ?? 0) < 5 ? `${saved[q.id] ? " · " : ""}${left[q.id] ?? 0} ${left[q.id] === 1 ? "check" : "checks"} left` : ""}
              </span>
            </div>
            {problem[q.id] && <p role="alert" className="mt-2 text-sm text-red-700">{problem[q.id]}</p>}
            {fb && (
              <div className={stale ? "opacity-60" : ""}>
                {stale && <p className="mt-2 text-xs text-stone-500">You have changed your answer since this was written.</p>}
                <WorkFeedback fb={fb} open />
              </div>
            )}
          </Card>
        );
      })}

      <Card>
        <H2>Before you hand it in</H2>
        <ol className="list-decimal space-y-4 pl-5 text-sm text-stone-800">
          <li>
            <p>Have the whole worksheet read once more.</p>
            <button type="button" onClick={() => void checkAll()} disabled={busy !== null || done === 0 || all.checksLeft <= 0} className={`${btnPrimary} mt-2`}>
              {busy === "all" ? "Reading your answers…" : "Check everything"}
            </button>
            {all.checksLeft < 5 && <span className="ml-3 text-xs text-stone-500">{all.checksLeft} left</span>}
            {problem.all && <p role="alert" className="mt-2 text-sm text-red-700">{problem.all}</p>}
            {all.feedback && <WorkFeedback fb={all.feedback} open />}
          </li>
          <li>
            <p>Open <a href={sheet.docUrl} target="_blank" rel="noreferrer" className="font-medium text-indigo-700 underline">your document</a> and paste each answer under its question.</p>
            <ul className="mt-2 space-y-2">
              {answerable.map((q) => (
                <li key={q.id} className="flex items-start justify-between gap-3 rounded-lg bg-stone-50 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-stone-500">{name(q)}</p>
                    <p className="whitespace-pre-wrap break-words">{(answers[q.id] ?? "").trim() || <span className="text-stone-400">No answer yet</span>}</p>
                  </div>
                  <button type="button" onClick={() => void copy(q.id)} disabled={!(answers[q.id] ?? "").trim()} className="shrink-0 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium disabled:opacity-50">{copied === q.id ? "Copied" : "Copy"}</button>
                </li>
              ))}
            </ul>
          </li>
          <li>
            <p>{meta.classroomUrl ? <a href={meta.classroomUrl} target="_blank" rel="noreferrer" className="font-medium text-indigo-700 underline">Open it in Classroom</a> : "Open it in Classroom"} and press Turn in.</p>
            {tick && (
              <form action={tickHomework} className="mt-2">
                <input type="hidden" name="id" value={tick.id} />
                <input type="hidden" name="done" value={tick.ticked ? "0" : "1"} />
                <button className={btnSecondary}>{tick.ticked ? "Undo “I did this”" : "I did this"}</button>
              </form>
            )}
          </li>
        </ol>
      </Card>
    </div>
  );
}

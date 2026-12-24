"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CoordinatePlaneInput } from "@/components/figures/CoordinatePlaneInput";
import { Figure } from "@/components/figures/Figure";
import { NumberLineInput } from "@/components/figures/NumberLineInput";
import { Markdown } from "@/components/Markdown";
import { emptyNumberLineDraft, emptyPlaneDraft, numberLineFromDraft, planeFromDraft, type NumberLineDraft, type PlaneDraft } from "@/lib/figures/draw";
import type { ChatMessage, SessionView } from "@/lib/session/service";
import type { TurnEvent } from "@/lib/session/turn";
import type { StudentQuestion } from "@/lib/types";
import { ScratchPad } from "@/components/ScratchPad";
import { TeachModal } from "@/components/TeachModal";
import type { TeachEvent, WorkedExample } from "@/lib/session/teach";

/** The "Teach me" example for one question. While `writing`, the example holds only the parts that have arrived. */
type Teach = { questionId: string; example: WorkedExample; writing: boolean; again: boolean; failed: string | null };
const blankExample: WorkedExample = { problem: "", steps: [], takeaway: "" };

type Answer = { text: string; choice: string | null; line: NumberLineDraft; plane: PlaneDraft; table: string[][] };

const freshAnswer = (q: StudentQuestion | null): Answer => ({
  text: "",
  choice: null,
  line: emptyNumberLineDraft,
  plane: emptyPlaneDraft,
  table: q?.draw_base?.kind === "table" ? q.draw_base.rows.map((r) => r.map(() => "")) : [],
});

/** Shrink a phone photo in the browser so uploads are quick and stay under the size limit. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.85));
  } catch {
    return file;
  }
}

export function PracticeClient({ initial }: { initial: SessionView }) {
  const [view, setView] = useState(initial);
  const [next, setNext] = useState<SessionView | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(initial.messages);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer>(() => freshAnswer(initial.question));
  const [photo, setPhoto] = useState<{ path: string; preview: string } | null>(null);
  const [chat, setChat] = useState("");
  const [scratch, setScratch] = useState("");
  const [teach, setTeach] = useState<Teach | null>(null);
  const [teachOpen, setTeachOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [solved, setSolved] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const q = view.question;

  // What is on screen right now, for work that finishes later (the "Teach me" example is written in the background).
  const live = useRef({ questionId: q?.id, busy });
  useEffect(() => {
    live.current = { questionId: q?.id, busy };
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, streaming]);

  function goNext() {
    if (!next) return;
    setView(next);
    setMessages(next.messages);
    setAnswer(freshAnswer(next.question));
    setPhoto(null);
    setScratch("");
    setTeach(null);
    setTeachOpen(false);
    setNext(null);
    setSolved(false);
    setError(null);
    window.scrollTo({ top: 0 });
  }

  async function send(body: Record<string, unknown>, echo: string | null, hasPhoto = false) {
    if (busy) return;
    setBusy(true);
    setError(null);
    if (echo !== null) setMessages((m) => [...m, { id: `local-${Date.now()}`, role: "student", content: echo, has_photo: hasPhoto }]);
    setStreaming("");
    let text = "";
    try {
      const res = await fetch("/api/student/turn", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: view.session_id, ...body }),
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error ?? "Something went wrong. Try again.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const event = JSON.parse(line) as TurnEvent;
          if (event.t === "text") {
            text += event.v;
            setStreaming(text);
          } else if (event.t === "error") {
            setError(event.message);
          } else if (event.t === "done") {
            const reply = text.trim();
            if (event.advanced) {
              if (reply) setMessages((m) => [...m, { id: `tutor-${Date.now()}`, role: "tutor", content: reply, has_photo: false }]);
              if (event.verdict === "skipped" || !reply) {
                // nothing to read: go straight on
                setView(event.view);
                setMessages(event.view.messages);
                setAnswer(freshAnswer(event.view.question));
                setSolved(false);
                window.scrollTo({ top: 0 });
              } else {
                setNext(event.view);
                setSolved(event.verdict === "correct");
              }
            } else {
              setView(event.view);
              setMessages(event.view.messages);
            }
            setPhoto(null);
          }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setStreaming(null);
      setBusy(false);
    }
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const blob = await shrink(file);
      const form = new FormData();
      form.set("photo", new File([blob], "work.jpg", { type: blob.type || "image/jpeg" }));
      form.set("session_id", view.session_id);
      const res = await fetch("/api/student/upload", { method: "POST", body: form });
      const j = await res.json().catch(() => null);
      if (!res.ok) throw new Error(j?.error ?? "Upload failed. Try again.");
      setPhoto({ path: j.path, preview: URL.createObjectURL(blob) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed. Try again.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function submitAnswer() {
    if (!q) return;
    const response: Record<string, unknown> = {};
    let echo = "";
    if (q.type === "multiple_choice" || q.type === "graph_select") {
      if (answer.choice) {
        response.choice_id = answer.choice;
        echo = `My answer: ${answer.choice}`;
      }
    } else if (q.type === "graph_draw" && q.draw_base) {
      if (q.draw_base.kind === "number_line" && answer.line.points.length) response.graph = numberLineFromDraft(q.draw_base, answer.line);
      if (q.draw_base.kind === "coordinate_plane" && answer.plane.points.length === 2) response.graph = planeFromDraft(q.draw_base, answer.plane);
      if (response.graph) echo = "My answer: (graph)";
    } else if (q.type === "table") {
      if (answer.table.some((r) => r.some((c) => c.trim()))) {
        response.table = answer.table;
        echo = "My answer: (table)";
      }
    } else if (answer.text.trim()) {
      response.text = answer.text.trim();
      echo = answer.text.trim();
    }
    const hasResponse = Object.keys(response).length > 0;
    if (!hasResponse && !photo) {
      setError("Add an answer first, or send a photo of your work.");
      return;
    }
    void send({ kind: "answer", response: hasResponse ? response : undefined, photo_path: photo?.path, scratch: scratch.trim() || undefined }, echo || "Here's my work.", Boolean(photo));
  }

  const closeTeach = useCallback(() => setTeachOpen(false), []);

  /**
   * "Teach me": open the pop-up at once and fill it in as a worked example of a
   * similar problem is written. Written once per question; after that it just reopens.
   */
  async function openTeach() {
    if (!q) return;
    setTeachOpen(true);
    if (teach?.questionId === q.id && !teach.failed) return;
    const questionId = q.id;
    setError(null);
    setTeach({ questionId, example: blankExample, writing: true, again: false, failed: null });
    // He may have moved on to another question by the time a part arrives.
    const change = (f: (t: Teach) => Teach) => setTeach((t) => (t && t.questionId === questionId ? f(t) : t));
    let finished = false;
    try {
      const res = await fetch("/api/student/teach", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session_id: view.session_id }) });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error ?? "Something went wrong. Try again.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const event = JSON.parse(line) as TeachEvent;
          if (event.t === "problem") {
            change((t) => ({ ...t, example: { ...t.example, problem: event.v } }));
          } else if (event.t === "step") {
            change((t) => {
              const steps = t.example.steps.slice();
              while (steps.length <= event.i) steps.push({ ask: "", work: "", why: "" });
              steps[event.i] = { ...steps[event.i], [event.part]: event.v };
              return { ...t, example: { ...t.example, steps } };
            });
          } else if (event.t === "takeaway") {
            change((t) => ({ ...t, example: { ...t.example, takeaway: event.v } }));
          } else if (event.t === "restart") {
            change((t) => ({ ...t, example: blankExample, again: true }));
          } else if (event.t === "error") {
            throw new Error(event.message);
          } else if (event.t === "done") {
            finished = true;
            change((t) => ({ ...t, example: event.example, writing: false }));
            // Show the note in the chat, unless he has moved on or is in the middle of answering.
            if (event.view.question?.id === questionId && live.current.questionId === questionId && !live.current.busy) {
              setView(event.view);
              setMessages(event.view.messages);
            }
          }
        }
      }
      if (!finished) throw new Error("Something went wrong. Try again.");
    } catch (e) {
      const failed = e instanceof Error ? e.message : "Something went wrong. Try again.";
      change((t) => ({ ...t, example: blankExample, writing: false, failed }));
    }
  }

  function sendChat(text: string) {
    const t = text.trim();
    if (!t) return;
    setChat("");
    void send({ kind: "chat", text: t }, t);
  }

  // ---------- finished ----------
  if (view.state !== "active" || !q) {
    const s = view.summary;
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold tracking-tight">Done: {view.set_title}</h1>
        <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-stone-200">
          {s?.text && <p className="text-lg">{s.text}</p>}
          {s && s.nailed.length > 0 && (
            <div>
              <h2 className="font-semibold text-emerald-800">You nailed</h2>
              <ul className="ml-5 list-disc">{s.nailed.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          )}
          {s && s.review.length > 0 && (
            <div>
              <h2 className="font-semibold text-amber-800">Worth another look</h2>
              <ul className="ml-5 list-disc">{s.review.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </div>
          )}
          {s?.next && <p className="text-stone-700"><span className="font-semibold">Next:</span> {s.next}</p>}
        </section>
        <Link href="/" className="block rounded-2xl bg-indigo-600 px-6 py-4 text-center text-lg font-bold text-white">Back to home</Link>
      </div>
    );
  }

  const locked = busy || next !== null;
  const isChoice = q.type === "multiple_choice" || q.type === "graph_select";
  const isTyped = q.type === "numeric" || q.type === "expression" || q.type === "short_answer";

  return (
    // On wide screens this breaks out of the narrow page column: scratch pad on the left, 20% wider than the question column.
    <div className="flex flex-col gap-4 lg:relative lg:left-1/2 lg:grid lg:w-[min(94vw,84rem)] lg:-translate-x-1/2 lg:grid-cols-[1.2fr_1fr] lg:items-start lg:gap-6">
      <ScratchPad value={scratch} onChange={setScratch} className="order-last h-96 lg:sticky lg:top-4 lg:order-none lg:h-[calc(100dvh-2rem)]" />
      <div className="min-w-0 space-y-4">
      <div>
        <div className="mb-1 flex justify-between text-sm text-stone-600">
          <span className="truncate pr-3">{view.set_title}</span>
          <span className="shrink-0">Question {view.position} of {view.total}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-stone-200" role="progressbar" aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.position - 1} aria-label="Progress">
          <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${((view.position - 1) / Math.max(1, view.total)) * 100}%` }} />
        </div>
      </div>

      {/* The question stays pinned while the answer box and the tutor chat scroll under it. */}
      <section aria-label="Question" className="sticky top-2 z-10 max-h-[45dvh] space-y-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-md ring-1 ring-stone-300 sm:p-5">
        <Markdown className="text-lg leading-relaxed">{q.prompt}</Markdown>
        {q.figure && <Figure spec={q.figure} />}
      </section>

      <section aria-label="Your answer" className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        {isChoice && q.options && (
          <fieldset className="space-y-2" disabled={locked}>
            <legend className="sr-only">Choose one</legend>
            {q.options.map((o) => (
              <label key={o.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${answer.choice === o.id ? "border-indigo-600 bg-indigo-50" : "border-stone-300"}`}>
                <input type="radio" name="choice" className="mt-1.5 h-4 w-4 accent-indigo-600" checked={answer.choice === o.id} onChange={() => setAnswer({ ...answer, choice: o.id })} />
                <span className="font-semibold">{o.id}.</span>
                <span className="min-w-0 flex-1 space-y-2">
                  {o.text && <Markdown>{o.text}</Markdown>}
                  {o.figure && <Figure spec={o.figure} />}
                </span>
              </label>
            ))}
          </fieldset>
        )}

        {isTyped && (
          <div>
            <label htmlFor="answer" className="mb-1 block text-sm font-medium text-stone-700">Your answer</label>
            {q.type === "short_answer" ? (
              <textarea id="answer" rows={3} disabled={locked} value={answer.text} onChange={(e) => setAnswer({ ...answer, text: e.target.value })} className="w-full rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
            ) : (
              <input id="answer" disabled={locked} value={answer.text} autoCapitalize="off" autoCorrect="off" spellCheck={false}
                onChange={(e) => setAnswer({ ...answer, text: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") submitAnswer(); }}
                placeholder={q.type === "expression" ? "for example  x <= 3" : ""}
                className="w-full rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
            )}
            {q.type === "expression" && <p className="mt-1 text-xs text-stone-500">Type &lt;= for ≤ and &gt;= for ≥.</p>}
          </div>
        )}

        {q.type === "graph_draw" && q.draw_base?.kind === "number_line" && (
          <NumberLineInput base={q.draw_base} value={answer.line} onChange={(line) => setAnswer({ ...answer, line })} disabled={locked} />
        )}
        {q.type === "graph_draw" && q.draw_base?.kind === "coordinate_plane" && (
          <CoordinatePlaneInput base={q.draw_base} value={answer.plane} onChange={(plane) => setAnswer({ ...answer, plane })} disabled={locked} />
        )}

        {q.type === "table" && q.draw_base?.kind === "table" && (
          <div className="overflow-x-auto">
            <table className="border-collapse text-sm">
              <thead>
                <tr>{q.draw_base.columns.map((c, i) => <th key={i} scope="col" className="border border-stone-300 bg-stone-100 px-3 py-1.5 text-left">{c}</th>)}</tr>
              </thead>
              <tbody>
                {q.draw_base.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c} className="border border-stone-300 px-2 py-1">
                        {cell.trim() !== "" ? <span className="px-1 tabular-nums">{cell}</span> : (
                          <input aria-label={`Row ${r + 1}, ${q.draw_base?.kind === "table" ? q.draw_base.columns[c] : ""}`} disabled={locked} value={answer.table[r]?.[c] ?? ""} inputMode="text"
                            onChange={(e) => setAnswer({ ...answer, table: answer.table.map((rr, ri) => rr.map((cc, ci) => (ri === r && ci === c ? e.target.value : cc))) })}
                            className="w-20 rounded-md border border-stone-300 px-2 py-1" />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {photo && (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.preview} alt="Your photo, ready to send" className="h-20 w-20 rounded-lg object-cover ring-1 ring-stone-300" />
            <button type="button" className="text-sm text-stone-600 underline" onClick={() => setPhoto(null)} disabled={locked}>Remove photo</button>
          </div>
        )}

        {next === null && (
          <div className="flex gap-2">
            <button type="button" onClick={submitAnswer} disabled={busy || uploading} className="flex-1 rounded-xl bg-indigo-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50">
              {busy ? "Checking…" : "Check my answer"}
            </button>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => onPhoto(e.target.files?.[0])} />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy || uploading} className="rounded-xl border border-stone-300 bg-white px-4 py-3 text-base font-medium disabled:opacity-50">
              {uploading ? "Uploading…" : "📷 Photo"}
            </button>
          </div>
        )}
      </section>

      {error && <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</div>}

      <section aria-label="Tutor chat" className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Tutor</h2>
        <div className="space-y-3" aria-live="polite">
          {messages.length === 0 && streaming === null && <p className="text-sm text-stone-500">Stuck, or want to check an idea? Ask here any time.</p>}
          {messages.map((m) => (
            <div key={m.id} className={m.role === "student" ? "flex justify-end" : "flex justify-start"}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${m.role === "student" ? "bg-indigo-600 text-white" : "bg-stone-100 text-stone-900"}`}>
                {m.has_photo && <p className="text-sm opacity-90">📷 Photo sent</p>}
                {m.role === "tutor" ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap break-words">{m.content}</p>}
              </div>
            </div>
          ))}
          {streaming !== null && (
            <div className="flex justify-start">
              <div className="max-w-[85%] rounded-2xl bg-stone-100 px-3.5 py-2.5 text-stone-900">
                {streaming ? <Markdown>{streaming}</Markdown> : <span className="text-stone-500">Thinking…</span>}
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {next !== null ? (
          <button type="button" onClick={goNext} autoFocus className={`mt-4 w-full rounded-xl px-4 py-3 text-base font-semibold text-white ${solved ? "bg-emerald-600" : "bg-indigo-600"}`}>
            {next.state === "active" ? "Next question →" : "See how you did →"}
          </button>
        ) : (
          <>
            <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); sendChat(chat); }}>
              <label htmlFor="chat" className="sr-only">Message the tutor</label>
              <input id="chat" value={chat} onChange={(e) => setChat(e.target.value)} disabled={busy} placeholder="Ask the tutor…" className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
              <button disabled={busy || !chat.trim()} className="rounded-xl bg-stone-800 px-4 py-2.5 font-semibold text-white disabled:opacity-40">Send</button>
            </form>
            <div className="mt-3 flex items-center justify-between">
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => sendChat("I'm stuck. Can I have a hint?")} className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium disabled:opacity-50">I&apos;m stuck</button>
                <button type="button" disabled={busy} onClick={() => void openTeach()} className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-900 disabled:opacity-50">Teach me</button>
              </div>
              <button type="button" disabled={busy} onClick={() => void send({ kind: "skip" }, null)} className="px-2 py-2 text-sm text-stone-500 underline disabled:opacity-50">Skip this one</button>
            </div>
          </>
        )}
      </section>
      </div>
      {teach && <TeachModal key={teach.questionId} example={teach.example} writing={teach.writing} again={teach.again} failed={teach.failed} onRetry={() => void openTeach()} sessionId={view.session_id} open={teachOpen} onClose={closeTeach} />}
    </div>
  );
}

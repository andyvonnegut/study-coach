"use client";

import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/Markdown";
import { SpeakButton } from "@/components/speech/SpeakButton";
import type { ChatMessage } from "@/lib/session/service";

type Props = {
  messages: ChatMessage[];
  /** The reply being written: null when there is none, "" before its first words arrive. */
  streaming: string | null;
  busy: boolean;
  /** Wording for the button that moves on, once this question is finished. */
  next: string | null;
  solved: boolean;
  onSend: (text: string) => void;
  onTeach: () => void;
  onNext: () => void;
  className?: string;
};

/**
 * The tutor conversation for one practice question. The pane takes the height
 * its place on the page gives it (never less than a few messages' worth) and
 * the messages scroll inside it, so a long conversation never makes the pane
 * taller and never pushes the answer box off the screen.
 */
export function TutorPane({ messages, streaming, busy, next, solved, onSend, onTeach, onNext, className = "" }: Props) {
  const [chat, setChat] = useState("");
  const paneRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const replying = streaming !== null;
  const seen = useRef({ count: messages.length, replying });

  // Follow the newest words inside the pane. The page stays where it is.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, streaming]);

  // Stacked under the answer box, a new message brings the pane into view. Beside it, the pane is already in view and nothing moves.
  useEffect(() => {
    const added = messages.length > seen.current.count || (replying && !seen.current.replying);
    seen.current = { count: messages.length, replying };
    if (added) paneRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, replying]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!chat.trim()) return;
    onSend(chat);
    setChat("");
  }

  return (
    <section ref={paneRef} aria-label="Tutor chat" className={`flex min-w-0 flex-col rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5 ${className}`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Tutor</h2>
        <SpeakButton />
      </div>
      {/* The messages sit on top of this box instead of inside it, so however many there are, they add nothing to its height. */}
      <div className="relative min-h-40 flex-1 lg:min-h-56">
      <div ref={listRef} className="absolute inset-0 space-y-3 overflow-y-auto pr-1 xl:overscroll-contain" aria-live="polite">
        {messages.length === 0 && !replying && <p className="text-sm text-stone-500">Stuck, or want to check an idea? Ask here any time.</p>}
        {messages.map((m) => (
          <div key={m.id} className={m.role === "student" ? "flex justify-end" : "flex justify-start"}>
            <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${m.role === "student" ? "bg-indigo-600 text-white" : "bg-stone-100 text-stone-900"}`}>
              {m.has_photo && <p className="text-sm opacity-90">📷 Photo sent</p>}
              {m.role === "tutor" ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap break-words">{m.content}</p>}
            </div>
          </div>
        ))}
        {replying && (
          <div className="flex justify-start">
            <div className="max-w-[85%] rounded-2xl bg-stone-100 px-3.5 py-2.5 text-stone-900">
              {streaming ? <Markdown>{streaming}</Markdown> : <span className="text-stone-500">Thinking…</span>}
            </div>
          </div>
        )}
      </div>
      </div>

      {next !== null ? (
        <button type="button" onClick={onNext} autoFocus className={`mt-4 w-full rounded-xl px-4 py-3 text-base font-semibold text-white ${solved ? "bg-emerald-600" : "bg-indigo-600"}`}>
          {next}
        </button>
      ) : (
        <>
          <form className="mt-4 flex gap-2" onSubmit={submit}>
            <label htmlFor="chat" className="sr-only">Message the tutor</label>
            <input id="chat" value={chat} onChange={(e) => setChat(e.target.value)} disabled={busy} placeholder="Ask the tutor…" className="min-w-0 flex-1 rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200" />
            <button disabled={busy || !chat.trim()} className="rounded-xl bg-stone-800 px-4 py-2.5 font-semibold text-white disabled:opacity-40">Send</button>
          </form>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => onSend("I'm stuck. Can I have a hint?")} className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium disabled:opacity-50">I&apos;m stuck</button>
            <button type="button" disabled={busy} onClick={onTeach} className="rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-sm font-medium text-indigo-900 disabled:opacity-50">Teach me</button>
          </div>
        </>
      )}
    </section>
  );
}

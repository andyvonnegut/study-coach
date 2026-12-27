"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Reply = { written: number; left: number; more: boolean; problems: string[]; error?: string };
const MAX_PASSES = 20;

/** Writes the summaries that are missing, calling again while posts are left and something is still being written. */
export function SummarizeNow({ waiting }: { waiting: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(waiting);
  const [problems, setProblems] = useState<string[]>([]);

  async function run() {
    setBusy(true);
    setProblems([]);
    try {
      for (let pass = 0; pass < MAX_PASSES; pass++) {
        const res = await fetch("/api/parent/curriculum", { method: "POST" });
        const j = (await res.json().catch(() => null)) as Reply | null;
        if (!res.ok || !j) throw new Error(j?.error ?? "The summaries could not be started.");
        setLeft(j.left);
        setProblems(j.problems);
        router.refresh();
        if (!j.more || j.written === 0) break;
      }
    } catch (e) {
      setProblems([e instanceof Error ? e.message : "The summaries could not be written."]);
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  if (left === 0 && !problems.length) return null;
  return (
    <div className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>{left > 0 ? `${left} ${left === 1 ? "post has" : "posts have"} no summary yet. ${busy ? "Reading them now; this page fills in as it goes." : "They are written by the daily run, or now."}` : "Every post has a summary."}</p>
        {left > 0 && <button onClick={run} disabled={busy} className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50">{busy ? "Summarizing…" : "Summarize now"}</button>}
      </div>
      {problems.map((p) => <p key={p} role="alert" className="mt-1 text-red-700">{p}</p>)}
    </div>
  );
}

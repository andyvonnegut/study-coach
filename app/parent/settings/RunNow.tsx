"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { btnPrimary } from "@/components/ui";

type Step = { counts: Record<string, number>; errors: string[]; more: boolean };
type Run = { id: string; status: "running" | "done" | "partial" | "failed"; steps: Record<string, Step>; error: string | null };

/** Runs the daily job on demand, calling again while it reports more work to do. */
export function RunNow() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setLog([]);
    try {
      for (let pass = 1; pass <= 8; pass++) {
        const res = await fetch("/api/pipeline/run", { method: "POST" });
        const j = (await res.json().catch(() => null)) as (Run & { error?: string }) | null;
        if (!res.ok || !j) throw new Error(j?.error ?? "The run failed to start.");
        if (j.status === "running") {
          setLog((l) => [...l, "Another run is already going. Try again in a few minutes."]);
          break;
        }
        const line = Object.entries(j.steps).map(([name, s]) => {
          const c = Object.entries(s.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`).join(", ");
          return `${name}: ${c || "nothing to do"}${s.errors.length ? ` (${s.errors.length} problem${s.errors.length > 1 ? "s" : ""})` : ""}`;
        });
        setLog((l) => [...l, `Pass ${pass}: ${line.join(" · ")}`]);
        router.refresh();
        if (j.status === "failed") throw new Error(j.error ?? "The run failed.");
        const blocked = Object.values(j.steps).some((s) => s.errors.some((e) => e.startsWith("skipped: Claude API")));
        if (j.status === "done" || blocked) break;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The run failed.");
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <div>
      <button onClick={run} disabled={busy} className={btnPrimary}>{busy ? "Running… this can take several minutes" : "Run now"}</button>
      {log.length > 0 && <ul className="mt-3 space-y-1 text-sm text-stone-700" aria-live="polite">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

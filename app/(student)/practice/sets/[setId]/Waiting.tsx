"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type Status = { state: string; total: number; checked: number; problem: boolean };

/**
 * Shown while a set is being written and checked. It asks how the set is doing
 * every few seconds (which also keeps the writing going) and reloads the page
 * when the set moves on.
 */
export function Waiting({ setId, state }: { setId: string; state: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    let gone = false;
    const ask = async () => {
      try {
        const res = await fetch(`/api/student/practice/status?set=${setId}`, { cache: "no-store" });
        if (!res.ok || gone) return;
        const next = (await res.json()) as Status;
        if (gone) return;
        setStatus(next);
        if (next.state !== state) router.refresh();
      } catch {
        // offline for a moment: the next ask will do
      }
    };
    void ask();
    const timer = setInterval(ask, 8000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [setId, state, router]);

  const checking = (status?.state ?? state) === "checking";
  return (
    <div className="space-y-2" aria-live="polite">
      <p className="flex items-center gap-2 font-medium">
        <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-indigo-600" aria-hidden />
        {checking ? "Written. Each question is being checked." : "Being written."}
      </p>
      {checking && status && status.total > 0 && <p className="text-sm text-stone-600">{status.checked} of {status.total} questions checked.</p>}
      {status?.problem && <p className="text-sm text-stone-600">It hit a problem and will be tried again in a few minutes.</p>}
    </div>
  );
}

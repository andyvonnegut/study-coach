"use client";

import { useSyncExternalStore } from "react";

function subscribe(change: () => void) {
  window.addEventListener("storage", change);
  return () => window.removeEventListener("storage", change);
}

/** A private reminder on this device. Flagging old work does not dismiss it. */
export function AskTeacher({ studentId, taskId }: { studentId: string; taskId: string }) {
  const key = `study:ask:${studentId}:${taskId}`;
  const marked = useSyncExternalStore(subscribe, () => {
    try { return window.localStorage.getItem(key) === "1"; }
    catch { return false; }
  }, () => false);
  return (
    <label className="mt-2 flex items-start gap-2 text-sm text-stone-600">
      <input type="checkbox" defaultChecked={marked} key={String(marked)} className="mt-0.5 h-4 w-4 accent-indigo-600"
        onChange={(event) => {
          try {
            if (event.target.checked) window.localStorage.setItem(key, "1");
            else window.localStorage.removeItem(key);
            window.dispatchEvent(new Event("storage"));
          } catch { /* The checkbox still works for this visit. */ }
        }}
      />
      Ask my teacher if they still accept this <span className="sr-only">(on this device)</span>
    </label>
  );
}

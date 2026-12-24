"use client";

import { useActionState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { btnPrimary, btnSecondary } from "@/components/ui";

type State = { ok: boolean; message: string } | null;

/** A form bound to a server action that reports back a short status line. */
export function ActionForm({ action, children, className }: { action: (prev: State, form: FormData) => Promise<State>; children: ReactNode; className?: string }) {
  const [state, run] = useActionState(action, null);
  return (
    <form action={run} className={className}>
      {children}
      {state && <p role="status" className={`mt-2 text-sm ${state.ok ? "text-emerald-700" : "text-red-700"}`}>{state.message}</p>}
    </form>
  );
}

export function Submit({ children, secondary, className }: { children: ReactNode; secondary?: boolean; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} className={`${secondary ? btnSecondary : btnPrimary} ${className ?? ""}`}>
      {pending ? "Working…" : children}
    </button>
  );
}

/** Button for a destructive server action: asks first, in the page (no browser dialog). */
export function ConfirmSubmit({ children, confirmLabel, className }: { children: ReactNode; confirmLabel: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <details className="inline-block">
      <summary className={`cursor-pointer list-none ${className ?? "text-sm text-red-700 underline"}`}>{children}</summary>
      <button disabled={pending} className="mt-1 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
        {pending ? "Working…" : confirmLabel}
      </button>
    </details>
  );
}

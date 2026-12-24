"use client";

import { useActionState } from "react";
import { sendLink, verifyCode, type LoginState } from "./actions";

const initial: LoginState = { step: "email", email: "", message: null, error: null };
const field = "w-full rounded-xl border border-stone-300 bg-white px-4 py-3 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200";
const button = "w-full rounded-xl bg-indigo-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-60";

export function LoginForm({ next, problem }: { next: string; problem: string | null }) {
  const [sent, send, sending] = useActionState(sendLink, initial);
  const [checked, check, checking] = useActionState(verifyCode, initial);
  const state = checked.error ? checked : sent;

  if (sent.step === "code") {
    return (
      <form action={check} className="space-y-4">
        <p className="text-stone-700" role="status">{sent.message}</p>
        <input type="hidden" name="email" value={sent.email} />
        <input type="hidden" name="next" value={next} />
        <label className="block text-sm font-medium text-stone-700" htmlFor="code">Code from the email</label>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" className={`${field} tracking-widest`} placeholder="123456" />
        {checked.error && <p className="text-sm text-red-700" role="alert">{checked.error}</p>}
        <button className={button} disabled={checking}>{checking ? "Checking…" : "Sign in"}</button>
      </form>
    );
  }
  return (
    <form action={send} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <label className="block text-sm font-medium text-stone-700" htmlFor="email">Email</label>
      <input id="email" name="email" type="email" autoComplete="email" required className={field} placeholder="you@example.com" defaultValue={state.email} />
      {(state.error ?? problem) && <p className="text-sm text-red-700" role="alert">{state.error ?? problem}</p>}
      <button className={button} disabled={sending}>{sending ? "Sending…" : "Email me a sign-in link"}</button>
    </form>
  );
}

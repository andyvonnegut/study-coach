"use client";

import { useActionState } from "react";
import { sendLink, signInWithGoogle, verifyCode, type LoginState } from "./actions";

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
    <div className="space-y-6">
      <form action={signInWithGoogle}>
        <input type="hidden" name="next" value={next} />
        <button className="flex w-full items-center justify-center gap-3 rounded-xl border border-stone-300 bg-white px-4 py-3 text-base font-semibold text-stone-800 hover:bg-stone-50">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18">
            <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
            <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
            <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z" />
            <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
          </svg>
          Continue with Google
        </button>
      </form>
      <p className="text-center text-sm text-stone-500">or get a link by email</p>
      <EmailForm send={send} sending={sending} next={next} state={state} problem={problem} />
    </div>
  );
}

function EmailForm({ send, sending, next, state, problem }: { send: (form: FormData) => void; sending: boolean; next: string; state: LoginState; problem: string | null }) {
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

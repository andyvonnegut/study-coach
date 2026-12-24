import Link from "next/link";
import type { ReactNode } from "react";

export const btnPrimary = "inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
export const btnSecondary = "inline-flex items-center justify-center rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-medium text-stone-800 hover:bg-stone-50 disabled:opacity-50";
export const btnDanger = "inline-flex items-center justify-center rounded-xl border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50";
export const input = "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-200";
export const label = "mb-1 block text-sm font-medium text-stone-700";

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-5 ${className ?? ""}`}>{children}</section>;
}

export function H2({ children }: { children: ReactNode }) {
  return <h2 className="mb-3 text-base font-semibold text-stone-900">{children}</h2>;
}

const TONES = {
  gray: "bg-stone-100 text-stone-700",
  green: "bg-emerald-100 text-emerald-800",
  amber: "bg-amber-100 text-amber-900",
  red: "bg-red-100 text-red-800",
  indigo: "bg-indigo-100 text-indigo-800",
} as const;

export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: keyof typeof TONES }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
}

export function Notice({ children, tone = "amber" }: { children: ReactNode; tone?: "amber" | "red" | "green" }) {
  const cls = tone === "red" ? "border-red-300 bg-red-50 text-red-900" : tone === "green" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-amber-300 bg-amber-50 text-amber-900";
  return <div role="status" className={`rounded-xl border px-4 py-3 text-sm ${cls}`}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-stone-500">{children}</p>;
}

export function SignOut() {
  return (
    <form action="/auth/signout" method="post">
      <button className="text-sm text-stone-500 underline">Sign out</button>
    </form>
  );
}

export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100">{children}</Link>;
}

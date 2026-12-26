"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOut } from "@/components/ui";

export function StudentNav() {
  const path = usePathname();
  const homework = path.startsWith("/homework");
  const lessons = path.startsWith("/lessons");
  const study = lessons || path.startsWith("/practice");
  function tab(href: string, title: string, current: boolean) {
    return (
      <Link href={href} aria-current={current ? "page" : undefined}
        className={`inline-flex min-h-11 items-center justify-center border-b-2 text-sm font-semibold ${current ? "border-indigo-600 text-indigo-700" : "border-transparent text-stone-600 hover:text-indigo-700"}`}>
        {title}
      </Link>
    );
  }

  return (
    <header className="mb-5">
      <div className="flex items-center justify-between gap-3 border-b border-stone-200 pt-2">
        <Link href="/" className="hidden font-bold tracking-tight sm:block">Study Coach</Link>
        <nav aria-label="Main" className="flex flex-1 justify-between sm:flex-none sm:gap-6">
          {tab("/", "Today", !study && !homework)}
          {tab("/homework", "Homework", homework)}
          {tab("/practice", "Study", study)}
        </nav>
        <details key={path} className="relative text-sm">
          <summary className="cursor-pointer list-none py-3 text-stone-600">Account <span aria-hidden>⌄</span></summary>
          <div className="absolute right-0 z-20 w-32 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-md"><SignOut /></div>
        </details>
      </div>
      {(path === "/practice" || path === "/lessons") && (
        <nav aria-label="Study" className="mt-2 flex gap-5">
          {tab("/practice", "Practice", !lessons)}
          {tab("/lessons", "Lessons", lessons)}
        </nav>
      )}
    </header>
  );
}

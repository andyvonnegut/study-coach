"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOut } from "@/components/ui";

const tabs = [
  ["/", "Today"],
  ["/homework", "Homework"],
  ["/practice", "Practice"],
  ["/lessons", "Lessons"],
  ["/grades", "Grades"],
] as const;

export function StudentNav() {
  const path = usePathname();
  return (
    <header className="mb-5">
      <div className="flex items-center justify-between pt-1">
        <Link href="/" className="font-bold tracking-tight">Study Coach</Link>
        <details key={path} className="relative text-sm">
          <summary className="cursor-pointer list-none py-3 text-stone-600">Account <span aria-hidden>⌄</span></summary>
          <div className="absolute right-0 z-20 w-32 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-md"><SignOut /></div>
        </details>
      </div>
      <nav aria-label="Main" className="flex justify-between border-b border-stone-200 text-xs min-[360px]:text-sm">
        {tabs.map(([href, title]) => {
          const current = path === href || path.startsWith(`${href}/`);
          return (
            <Link key={href} href={href} aria-current={current ? "page" : undefined}
              className={`inline-flex min-h-11 items-center justify-center border-b-2 font-semibold sm:px-3 ${current ? "border-indigo-600 text-indigo-700" : "border-transparent text-stone-600 hover:text-indigo-700"}`}>
              {title}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}

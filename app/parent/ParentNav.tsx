"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const sections = [
  { label: "Today", links: [["Today", "/parent"]] },
  { label: "Schoolwork", links: [
    ["Homework", "/parent/homework"], ["Curriculum", "/parent/curriculum"], ["Classwork", "/parent/classwork"],
    ["Classes", "/parent/classes"], ["Add", "/parent/add"],
  ] },
  { label: "Progress", links: [["Progress", "/parent/progress"], ["Reports", "/parent/reports"]] },
  { label: "More", links: [["Settings", "/parent/settings"], ["Daily email", "/parent/email"]] },
] as const;

/** `review`: how many things read from teachers' posts are waiting for the parent under Classwork. */
export function ParentNav({ review = 0 }: { review?: number }) {
  const pathname = usePathname();
  // Practice previews are managed from their class.
  const path = pathname.startsWith("/parent/sets/") ? "/parent/classes" : pathname;
  const matches = (href: string) => path === href || (href !== "/parent" && path.startsWith(`${href}/`));
  const current = sections.find(({ links }) => links.some(([, href]) => matches(href)));
  return (
    <div className="mb-5 print:hidden">
      <nav aria-label="Sections" className="flex justify-between gap-0.5 rounded-xl bg-stone-100 p-1 text-xs font-semibold sm:justify-start sm:gap-2 sm:text-sm">
        {sections.map((section) => (
          <Link key={section.label} href={section.links[0][1]} aria-current={section === current ? "location" : undefined}
            className={`grow rounded-lg px-1 py-3 text-center sm:grow-0 sm:px-5 ${section === current ? "bg-indigo-600 text-white shadow-sm" : "text-stone-700 hover:bg-stone-200"}`}>
            {section.label}
          </Link>
        ))}
      </nav>
      {current && current.links.length > 1 && (
        <nav aria-label={current.label} className="flex flex-wrap items-center justify-between border-b border-stone-200 text-xs sm:justify-start sm:gap-3 sm:text-sm">
          {current.links.map(([label, href]) => (
            <Link key={href} href={href} aria-current={matches(href) ? (pathname === href ? "page" : "location") : undefined}
              className={`-mb-px border-b-2 px-1 py-3 sm:px-3 ${matches(href) ? "border-indigo-600 font-semibold text-indigo-800" : "border-transparent font-medium text-stone-600 hover:text-stone-900"}`}>
              {label}{href === "/parent/classwork" && review > 0 && <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[0.7rem] font-semibold text-amber-900">{review}<span className="sr-only"> to review</span></span>}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}

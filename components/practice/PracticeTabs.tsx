import Link from "next/link";

const tab = (on: boolean) => `-mb-px inline-flex min-h-11 items-center border-b-2 px-1 text-sm ${on ? "border-indigo-600 font-semibold text-indigo-800" : "border-transparent font-medium text-stone-600 hover:text-stone-900"}`;

/** Under the Practice tab: what a parent assigned, and everything he can practise. `waiting` is how much of the first is still to do. */
export function PracticeTabs({ current, waiting }: { current: "assigned" | "all"; waiting: number }) {
  return (
    <nav aria-label="Practice" className="flex gap-4 border-b border-stone-200">
      <Link href="/practice/assigned" aria-current={current === "assigned" ? "page" : undefined} className={tab(current === "assigned")}>
        Assigned{waiting > 0 && <span className="ml-1.5 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[0.7rem] font-semibold text-white">{waiting}<span className="sr-only"> to do</span></span>}
      </Link>
      <Link href="/practice" aria-current={current === "all" ? "page" : undefined} className={tab(current === "all")}>All practice</Link>
    </nav>
  );
}

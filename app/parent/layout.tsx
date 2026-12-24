import Link from "next/link";
import { NavLink, Notice, SignOut } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { getLlmStatus } from "@/lib/llm";

export default async function ParentLayout({ children }: { children: React.ReactNode }) {
  await requirePage("parent");
  const status = await getLlmStatus();
  return (
    <div className="mx-auto min-h-dvh max-w-4xl px-4 pb-16">
      <header className="flex items-center justify-between py-4">
        <Link href="/parent" className="text-lg font-bold tracking-tight">Study Coach <span className="font-normal text-stone-500">· parent</span></Link>
        <SignOut />
      </header>
      <nav aria-label="Sections" className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-stone-200 pb-2">
        <NavLink href="/parent">Overview</NavLink>
        <NavLink href="/parent/add">Add</NavLink>
        <NavLink href="/parent/classes">Classes</NavLink>
        <NavLink href="/parent/progress">Progress</NavLink>
        <NavLink href="/parent/settings">Settings</NavLink>
      </nav>
      {status && (
        <div className="mb-5">
          <Notice tone="red"><strong>The tutor is paused.</strong> {status.message}</Notice>
        </div>
      )}
      <main>{children}</main>
    </div>
  );
}

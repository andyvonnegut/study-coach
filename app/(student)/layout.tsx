import Link from "next/link";
import { SignOut } from "@/components/ui";
import { requirePage } from "@/lib/auth";

export default async function StudentLayout({ children }: { children: React.ReactNode }) {
  await requirePage("student");
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pb-10">
      <header className="flex items-center justify-between py-4">
        <Link href="/" className="text-lg font-bold tracking-tight">Study Coach</Link>
        <nav className="flex items-center gap-4 text-sm"><Link href="/homework" className="font-medium text-indigo-700 underline">Homework</Link><Link href="/lessons" className="font-medium text-indigo-700 underline">Lessons</Link><Link href="/practice" className="font-medium text-indigo-700 underline">Practice</Link><SignOut /></nav>
      </header>
      <main className="flex-1">{children}</main>
    </div>
  );
}

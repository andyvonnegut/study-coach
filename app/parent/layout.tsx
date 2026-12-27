import Link from "next/link";
import { ParentNav } from "./ParentNav";
import { Notice, SignOut } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { getLlmStatus } from "@/lib/llm";
import { db, must } from "@/lib/supabase/admin";

export default async function ParentLayout({ children }: { children: React.ReactNode }) {
  await requirePage("parent");
  const status = await getLlmStatus();
  const review = (must(await db().from("schoolwork_items").select("id").eq("state", "review"), "schoolwork review") as { id: string }[]).length;
  return (
    <div className="mx-auto min-h-dvh max-w-4xl px-4 pb-16 has-[[data-wide]]:max-w-6xl print:max-w-none print:px-0 print:pb-0">
      <header className="flex items-center justify-between py-4 print:hidden">
        <Link href="/parent" className="text-lg font-bold tracking-tight">Study Coach <span className="font-normal text-stone-500">· parent</span></Link>
        <SignOut />
      </header>
      <ParentNav review={review} />
      {status && (
        <div className="mb-5 print:hidden">
          <Notice tone="red"><strong>The tutor is paused.</strong> {status.message}</Notice>
        </div>
      )}
      <main>{children}</main>
    </div>
  );
}

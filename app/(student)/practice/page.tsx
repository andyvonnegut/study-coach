import Link from "next/link";
import { PracticeTabs } from "@/components/practice/PracticeTabs";
import { KIND_LABEL, SetAction } from "@/components/practice/SetAction";
import { Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { localDate } from "@/lib/dates";
import { assignedPractice } from "@/lib/practice/assign";
import { replaces } from "@/lib/practice/replacement";
import { library, type LibraryEntry } from "@/lib/practice/library";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow } from "@/lib/types";

const rank = (e: LibraryEntry) => (e.state === "writing" || e.state === "checking" ? 0 : e.active ? 1 : e.state === "ready" && !e.finished.length ? 2 : e.state === "ready" ? 3 : 4);

/** Every practice set he has: the ones waiting, the ones in progress, and the ones he can do again. */
export default async function PracticeLibrary() {
  const profile = await requirePage("student");
  const list = await library(profile.id);
  const { pending } = await assignedPractice(profile.id, localDate(profile.timezone));
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const withSets = classes.filter((c) => list.some((e) => e.set.class_id === c.id));

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Practice</h1>
        <Link href="/lessons" className="text-sm font-medium text-indigo-700 underline">Make more from lessons</Link>
      </div>
      <PracticeTabs current="all" waiting={pending.length} />
      <p className="text-sm text-stone-600">Everything you can practise. A finished set stays here, so you can do it again before a test.</p>
      {list.length === 0 && <Card><Empty>No practice yet. Open Lessons and press Make practice on one.</Empty></Card>}
      {withSets.map((c) => (
        <Card key={c.id}>
          <H2>{c.name}</H2>
          <ul className="divide-y divide-stone-100">
            {list.filter((e) => e.set.class_id === c.id).sort((a, b) => rank(a) - rank(b) || b.set.created_at.localeCompare(a.set.created_at)).map((e) => (
              <li key={e.set.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium"><Link href={`/practice/sets/${e.set.id}`} className="underline decoration-stone-300">{e.set.title}</Link></p>
                  <p className="text-sm text-stone-500">
                    {[KIND_LABEL[e.set.kind], e.active ? "In progress" : replaces(e.set) ? "New version" : "", e.lessons.length > 1 ? `${e.lessons.length} lessons` : "", e.finished.length ? `finished ${e.finished.length === 1 ? "once" : `${e.finished.length} times`}` : ""].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <SetAction entry={e} />
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

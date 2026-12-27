import Link from "next/link";
import { PracticeTabs } from "@/components/practice/PracticeTabs";
import { SetAction } from "@/components/practice/SetAction";
import { Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { localDate, prettyDate } from "@/lib/dates";
import { assignedPractice } from "@/lib/practice/assign";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow } from "@/lib/types";

/** Practice a parent assigned: what is still to do, soonest first, and what he has finished. */
export default async function AssignedPractice() {
  const profile = await requirePage("student");
  const today = localDate(profile.timezone);
  const { pending, done } = await assignedPractice(profile.id, today);
  const classes = must(await db().from("classes").select("id, name"), "classes") as Pick<ClassRow, "id" | "name">[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Practice</h1>
      <PracticeTabs current="assigned" waiting={pending.length} />
      <p className="text-sm text-stone-600">Practice your parent picked for you. You can stop part way and come back: your answers are kept.</p>

      {pending.length === 0 ? (
        <Card><Empty>Nothing assigned right now. <Link href="/practice" className="text-indigo-700 underline">All practice</Link> has everything else.</Empty></Card>
      ) : (
        <Card>
          <H2>To do</H2>
          <ul className="divide-y divide-stone-100">
            {pending.map(({ assignment, entry, dueLabel, overdue }) => (
              <li key={assignment.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="wrap-anywhere font-medium"><Link href={`/practice/sets/${entry.set.id}`} className="underline decoration-stone-300">{entry.set.title}</Link></p>
                  <p className="text-sm text-stone-600">
                    {className(entry.set.class_id)} · <span className={overdue ? "font-medium text-amber-800" : ""}>{dueLabel}</span>{entry.active ? " · In progress" : ""}
                  </p>
                </div>
                <SetAction entry={entry} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {done.length > 0 && (
        <Card>
          <details>
            <summary className="cursor-pointer font-semibold">Done · {done.length}</summary>
            <ul className="mt-2 divide-y divide-stone-100">
              {done.map(({ assignment, entry, done: run }) => (
                <li key={assignment.id} className="py-2.5 last:pb-0">
                  <p className="wrap-anywhere font-medium">{entry.set.title}</p>
                  <p className="text-sm text-stone-600">
                    {className(entry.set.class_id)} · Finished {prettyDate(localDate(profile.timezone, new Date(run!.finished_at!)))} · <Link href={`/practice/${run!.id}`} className="text-indigo-700 underline">Look back at it</Link>
                  </p>
                </li>
              ))}
            </ul>
          </details>
        </Card>
      )}
    </div>
  );
}

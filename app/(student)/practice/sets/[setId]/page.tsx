import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { KIND_LABEL, MakePractice, SetAction } from "@/components/practice/SetAction";
import { Card, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { prettyDate, localDate } from "@/lib/dates";
import { EST_PER_PART_USD } from "@/lib/practice/lessons";
import { entryFor } from "@/lib/practice/library";
import { allowance } from "@/lib/practice/limit";
import { db } from "@/lib/supabase/admin";
import type { ClassRow } from "@/lib/types";
import { Waiting } from "./Waiting";

/** One practice set: what it covers, whether it is ready, and how he did on it before. */
export default async function PracticeSet({ params }: { params: Promise<{ setId: string }> }) {
  const profile = await requirePage("student");
  const id = z.string().uuid().safeParse((await params).setId);
  const entry = id.success ? await entryFor(id.data, profile.id) : null;
  // sets that were never his to see: drafts and put-aside sets that were not made from lessons
  if (!entry || (!entry.set.build && entry.set.status !== "ready")) notFound();
  const { set, state, lessons, finished } = entry;
  const cls = (await db().from("classes").select("*").eq("id", set.class_id).maybeSingle()).data as ClassRow | null;
  const units = [...new Set(lessons.map((l) => l.topic ?? "No unit"))];
  const waiting = state === "writing" || state === "checking";
  const { left } = await allowance(profile.id, profile.timezone);
  const capped = left < EST_PER_PART_USD;
  const lessonIds = lessons.map((l) => l.id);
  const back = lessons.length === 1 && cls ? `/lessons?class=${cls.id}` : "/lessons";

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-stone-500">{[cls?.name, KIND_LABEL[set.kind]].filter(Boolean).join(" · ")}</p>
        <Link href="/practice" className="shrink-0 text-sm text-indigo-700 underline">All practice</Link>
      </div>
      <h1 className="text-2xl font-bold tracking-tight">{set.title}</h1>

      <Card>
        {waiting && (
          <div className="space-y-3">
            <Waiting setId={set.id} state={state} />
            <p className="text-sm text-stone-600">This takes about {(set.build?.parts ?? 1) > 1 ? "10 to 15" : "5 to 10"} minutes. You can leave this page: it will be under Practice when it is ready.</p>
          </div>
        )}
        {state === "ready" && (
          <div className="space-y-3 text-center">
            <SetAction entry={entry} big />
            {finished.length > 0 && <p className="text-sm text-stone-600">You have finished this {finished.length === 1 ? "once" : `${finished.length} times`}{finished[0].finished_at ? `, last on ${prettyDate(localDate(profile.timezone, new Date(finished[0].finished_at)))}` : ""}.</p>}
          </div>
        )}
        {state === "with_parent" && <p className="text-sm text-stone-700">Too few of the questions passed their check, so a parent needs to look at this one before you can use it.</p>}
        {state === "failed" && (
          <div className="space-y-3">
            <p className="text-sm text-stone-700">This one couldn&apos;t be written.</p>
            {lessonIds.length > 0 && !capped && <MakePractice lessons={lessonIds} back={back} label="Try again" fresh />}
          </div>
        )}
      </Card>

      {finished[0]?.summary?.text && (
        <Card>
          <H2>Last time</H2>
          <p className="text-sm text-stone-700">{finished[0].summary.text}</p>
          <p className="mt-1 text-sm"><Link href={`/practice/${finished[0].id}`} className="text-indigo-700 underline">Look back at it</Link></p>
        </Card>
      )}

      {lessons.length > 0 && (
        <Card>
          <H2>Made from</H2>
          {lessons.length <= 8 ? (
            <ul className="space-y-1 text-sm">
              {lessons.map((l) => <li key={l.id}>{l.title}{l.topic ? <span className="text-stone-500"> · {l.topic}</span> : null}</li>)}
            </ul>
          ) : (
            <ul className="space-y-1 text-sm">
              {units.map((u) => <li key={u}>{u} <span className="text-stone-500">· {lessons.filter((l) => (l.topic ?? "No unit") === u).length} lessons</span></li>)}
            </ul>
          )}
          {state === "ready" && finished.length > 0 && lessonIds.length > 0 && !capped && (
            <div className="mt-3"><MakePractice lessons={lessonIds} back={back} label="New questions on the same lessons" fresh quiet /></div>
          )}
        </Card>
      )}
    </div>
  );
}

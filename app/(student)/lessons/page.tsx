import Link from "next/link";
import { TopicList } from "@/components/classwork/Items";
import { Card, Empty, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { isLesson, lessonsTab } from "@/lib/classroom/view";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, ClassworkRow } from "@/lib/types";

const chip = (on: boolean) => `rounded-full border px-3 py-1 ${on ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`;

/** Notes, slides, readings and practice games the teachers posted, by class and unit. */
export default async function StudentLessons({ searchParams }: { searchParams: Promise<{ class?: string }> }) {
  await requirePage("student");
  const { class: only } = await searchParams;
  const classes = must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
  const all = (must(await db().from("classwork").select("*").is("removed_at", null).order("position"), "classwork") as ClassworkRow[]).filter(isLesson);
  const withLessons = classes.filter((c) => all.some((w) => w.class_id === c.id));
  const cls = only ? withLessons.find((c) => c.id === only) ?? null : null;
  const rows = cls ? all.filter((w) => w.class_id === cls.id) : all;
  const files = rows.length ? (must(await db().from("classwork_files").select("*").in("classwork_id", rows.map((r) => r.id)), "classwork files") as ClassworkFileRow[]) : [];

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Lessons</h1>
        <Link href="/" className="text-sm text-indigo-700 underline">Back to practice</Link>
      </div>
      <p className="text-sm text-stone-600">Class notes, slides, readings and practice games your teachers posted in Classroom.</p>

      {withLessons.length > 1 && (
        <nav aria-label="Filter by class" className="flex flex-wrap gap-1.5 text-sm">
          <Link href="/lessons" className={chip(!cls)}>All classes</Link>
          {withLessons.map((c) => <Link key={c.id} href={`/lessons?class=${c.id}`} className={chip(cls?.id === c.id)}>{c.name}</Link>)}
        </nav>
      )}

      {rows.length === 0 && <Card><Empty>Nothing here yet.</Empty></Card>}
      {(cls ? [cls] : withLessons).map((c) => (
        <Card key={c.id}>
          <H2>{c.name}</H2>
          <TopicList groups={lessonsTab(rows.filter((w) => w.class_id === c.id))} openFirst={Boolean(cls)} files={files} fileBase="/api/student/classwork/file" plain thumbs />
        </Card>
      ))}
    </div>
  );
}

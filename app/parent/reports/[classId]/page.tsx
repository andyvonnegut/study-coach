import Link from "next/link";
import { notFound } from "next/navigation";
import { ReportView } from "@/components/ReportView";
import { requirePage } from "@/lib/auth";
import { addDays } from "@/lib/dates";
import { buildWeeklyReport, weekStart } from "@/lib/reports";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, Profile } from "@/lib/types";
import { PrintButton } from "../PrintButton";

export default async function ClassReportPage({ params, searchParams }: { params: Promise<{ classId: string }>; searchParams: Promise<{ week?: string }> }) {
  const me = await requirePage("parent");
  const { classId } = await params;
  const { week } = await searchParams;
  const cls = (await db().from("classes").select("*").eq("id", classId).maybeSingle()).data as ClassRow | null;
  if (!cls) notFound();
  const student = (must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[])[0] ?? null;
  const tz = student?.timezone || me.timezone || "America/New_York";
  const from = weekStart(week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : new Date().toISOString().slice(0, 10));
  const report = student ? await buildWeeklyReport({ classId, studentId: student.id, from, tz }) : null;
  const who = student?.display_name?.trim() || "Student";

  return (
    <div className="space-y-6 print:text-[11pt]">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-sm">
          <Link href="/parent/reports" className="text-indigo-700 underline">← All reports</Link>
          <span className="mx-2 text-stone-400">|</span>
          <Link href={`/parent/reports/${classId}?week=${addDays(from, -7)}`} className="text-indigo-700 underline">Previous week</Link>
          <span className="mx-2 text-stone-400">|</span>
          <Link href={`/parent/reports/${classId}?week=${addDays(from, 7)}`} className="text-indigo-700 underline">Next week</Link>
        </p>
        <PrintButton />
      </div>

      <ReportView who={who} className={cls.name} from={from} tz={tz} report={report} />
    </div>
  );
}

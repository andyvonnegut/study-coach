import { notFound } from "next/navigation";
import { z } from "zod";
import { requirePage } from "@/lib/auth";
import { CHECKS_PER_ANSWER, CHECKS_PER_SHEET } from "@/lib/coach/check";
import type { WorkFeedbackRow } from "@/lib/coach/schema";
import { sheetView } from "@/lib/coach/sheets";
import { daysBetween, localDate, prettyDate, prettyTime } from "@/lib/dates";
import { homeworkState } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkRow } from "@/lib/types";
import { WorkClient } from "./WorkClient";

/** A worksheet from Classroom, done here: type each answer, check it, then copy the answers into the document. */
export default async function HomeworkWorkPage({ params }: { params: Promise<{ sheetId: string }> }) {
  const profile = await requirePage("student");
  const { sheetId } = await params;
  if (!z.string().uuid().safeParse(sheetId).success) notFound();
  const view = await sheetView(sheetId, profile.id);
  if (!view) notFound();
  const item = must(await db().from("classwork").select("*").eq("id", view.sheet.classwork_id).single(), "classwork") as ClassworkRow;
  const cls = ((await db().from("classes").select("name").eq("id", item.class_id).maybeSingle()).data as Pick<ClassRow, "name"> | null) ?? null;
  const homework = (must(await db().from("assignments").select("*").eq("classwork_id", item.id).limit(1), "assignment") as AssignmentRow[])[0] ?? null;
  const all = must(await db().from("work_feedback").select("*").eq("sheet_id", view.sheet.id).order("created_at", { ascending: false }), "feedback") as WorkFeedbackRow[];
  const byQuestion: Record<string, WorkFeedbackRow> = {};
  for (const f of all) if (f.question_id && !byQuestion[f.question_id]) byQuestion[f.question_id] = f;
  const whole = all.filter((f) => !f.question_id);
  const today = localDate(profile.timezone);
  const state = homework && homeworkState(homework, today);
  const closed = state === "done" || state === "not_needed";
  const practice = homework && !closed && state !== "says_done"
    ? must(await db().from("question_sets").select("id").eq("assignment_id", homework.id).eq("status", "ready").order("created_at", { ascending: false }).limit(1), "related practice") as { id: string }[]
    : [];
  const date = homework ? homework.due_date : item.due_date;
  const time = date === item.due_date && item.due_time ? ` at ${prettyTime(item.due_time)}` : "";
  const n = date ? daysBetween(today, date) : null;
  const due = n === null ? null : n === 0 ? "due today" : n === 1 ? "due tomorrow" : n < 0 ? `was due ${prettyDate(date!)}` : `due ${prettyDate(date!)}`;
  return (
    <WorkClient
      sheet={{ id: view.sheet.id, title: view.sheet.title || item.title, instructions: view.sheet.instructions, passage: view.sheet.passage, docUrl: view.sheet.doc_url }}
      questions={view.questions.map((q) => ({ id: q.id, label: q.label, prompt: q.prompt, kind: q.kind, options: q.options, inDocOnly: q.in_doc_only, answer: q.answer, checksLeft: Math.max(0, CHECKS_PER_ANSWER - q.checks), feedback: byQuestion[q.id] ?? null }))}
      whole={{ feedback: whole[0] ?? null, checksLeft: Math.max(0, CHECKS_PER_SHEET - whole.length) }}
      meta={{
        className: cls?.name ?? "", due: due && due + time, classroomUrl: item.source_url, grade: profile.grade_level ?? null,
        classId: item.class_id, practiceId: practice[0]?.id,
        closed: state === "not_needed" ? "Excused" : closed ? homework?.parent_mark === "done" ? "Confirmed at home" : "Submitted" : undefined,
      }}
      tick={homework && !closed ? { id: homework.id, ticked: state === "says_done" } : null}
    />
  );
}

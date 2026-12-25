/**
 * TEMPORARY. A daily email to the student listing the Classroom work due on or
 * before CATCH_UP_THROUGH that Classroom still shows as not handed in, with a
 * link to each. It stops by itself when the list is empty, and parents are
 * told once. After that, delete this file, emails/CatchUp.tsx,
 * tests/catchup.test.ts, the call in app/api/cron/email/route.ts, the preview
 * in app/parent/email/page.tsx and the "Older work to finish" card in
 * app/(student)/homework/page.tsx.
 */
import { createElement } from "react";
import { CatchUp, CatchUpDone } from "@/emails/CatchUp";
import { classroomFreshness } from "@/lib/classroom/fresh";
import { readySheets } from "@/lib/coach/sheets";
import { localDate, prettyDate } from "@/lib/dates";
import { sendOnce, type SendResult } from "@/lib/email";
import { env } from "@/lib/env";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkRow, Profile } from "@/lib/types";

export const CATCH_UP_THROUGH = "2026-12-10";

export type CatchUpItem = { title: string; className: string; due: string; url: string | null; hasWork: boolean; classworkId: string; /** Worksheets that can be done in Study Coach, when there are any. */ work: { title: string; url: string }[] };

/** Classroom's own word for the item decides, not the marks made in this app. */
const open = (status: string | null) => !status || /missing|assigned/i.test(status);

export async function catchUpList(): Promise<CatchUpItem[]> {
  const rows = must(await db().from("classwork").select("*").lte("due_date", CATCH_UP_THROUGH).is("removed_at", null).order("due_date", { ascending: true }), "classwork") as ClassworkRow[];
  const classes = must(await db().from("classes").select("id, name"), "classes") as Pick<ClassRow, "id" | "name">[];
  const homework = must(await db().from("assignments").select("classwork_id, parent_mark").eq("parent_mark", "not_needed"), "assignments") as Pick<AssignmentRow, "classwork_id" | "parent_mark">[];
  // A parent's "Not needed" is the one mark that takes an item off: work the teacher no longer accepts.
  const notNeeded = new Set(homework.map((h) => h.classwork_id));
  const left = rows.filter((r) => r.due_date && r.kind !== "material" && r.kind !== "announcement" && open(r.classroom_status) && !notNeeded.has(r.id));
  const sheets = await readySheets(left.map((r) => r.id));
  return left.map((r) => ({
    title: r.title,
    className: classes.find((c) => c.id === r.class_id)?.name ?? "",
    due: prettyDate(r.due_date!),
    url: r.source_url,
    hasWork: (r.submitted ?? []).length > 0,
    classworkId: r.id,
    work: (sheets.get(r.id) ?? []).map((s) => ({ title: s.title, url: `${env.appUrl()}/homework/work/${s.id}` })),
  }));
}

export type CatchUpResult = { state: "sent" | "stale" | "finished" | "nobody"; left: number; results: SendResult[] };

/** Called by the 3:00 PM schedule. One email a day to the student while anything is left; one note to parents when nothing is. */
export async function sendCatchUp(now: Date = new Date()): Promise<CatchUpResult> {
  const fresh = await classroomFreshness(now);
  // Without a reading today the list may be out of date: say nothing instead of repeating it.
  if (!fresh.configured || fresh.stale) return { state: "stale", left: 0, results: [] };
  const items = await catchUpList();
  const people = [...env.allowedEmails()];
  const profiles = must(await db().from("profiles").select("*"), "profiles") as Profile[];
  const student = profiles.find((p) => p.role === "student");
  const tz = student?.timezone ?? "America/New_York";
  const name = student?.display_name?.trim().split(/\s+/)[0] ?? "";
  const results: SendResult[] = [];
  if (items.length === 0) {
    for (const [email, role] of people) {
      if (role !== "parent") continue;
      results.push(await sendOnce({ kind: "catch_up_done", to: email, subject: "The older Classroom work is all handed in", identity: [CATCH_UP_THROUGH], body: createElement(CatchUpDone, { studentName: name, through: prettyDate(CATCH_UP_THROUGH) }) }));
    }
    return { state: "finished", left: 0, results };
  }
  for (const [email, role] of people) {
    if (role !== "student") continue;
    results.push(
      await sendOnce({
        kind: "catch_up",
        to: email,
        subject: `${items.length} older ${items.length === 1 ? "assignment" : "assignments"} to finish in Classroom`,
        identity: [localDate(tz, now)],
        body: createElement(CatchUp, { studentName: name, items, appUrl: env.appUrl() }),
      }),
    );
  }
  return { state: results.length ? "sent" : "nobody", left: items.length, results };
}

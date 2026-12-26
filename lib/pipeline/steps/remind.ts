import { createElement } from "react";
import { ParentAlert } from "@/emails/ParentAlert";
import { ParentDigest } from "@/emails/ParentDigest";
import { DEFAULT_PREFS } from "@/lib/auth";
import { addDays, isoWeek, prettyDate, weekday } from "@/lib/dates";
import { sendOnce } from "@/lib/email";
import { env } from "@/lib/env";
import { parentHomework } from "@/lib/homework";
import { getLlmStatus } from "@/lib/llm";
import { parentProgress } from "@/lib/parent-progress";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ImportRow, Profile, QuestionSetRow } from "@/lib/types";
import type { StepContext, StepResult } from "../types";

async function weeklyDeadlines(today: string) {
  const [courses, work] = await Promise.all([
    db().from("classes").select("id, name"),
    db().from("assignments").select("class_id, title, due_date, status, parent_mark, student_done_at")
      .gte("due_date", today).lte("due_date", addDays(today, 7)),
  ]);
  const names = new Map(must(courses, "classes").map((c) => [c.id, c.name]));
  const { dueToday, dueTomorrow, week } = parentHomework(must(work, "assignments") as AssignmentRow[], today);
  return [...dueToday, ...dueTomorrow, ...week].map((a) => ({ title: a.title, className: names.get(a.class_id) ?? "", due: prettyDate(a.due_date!) }));
}

export async function remindStep(ctx: StepContext): Promise<StepResult> {
  const result: StepResult = { counts: { sent: 0, already_sent: 0, skipped: 0, no_provider: 0, failed: 0 }, errors: [], more: false };
  const appUrl = env.appUrl();
  const profiles = must(await db().from("profiles").select("*"), "profiles") as Profile[];
  const dow = weekday(ctx.today);
  const tally = (r: keyof StepResult["counts"] | string) => (result.counts[r] = (result.counts[r] ?? 0) + 1);

  let upcoming: Awaited<ReturnType<typeof weeklyDeadlines>> | undefined;
  let progress: Awaited<ReturnType<typeof parentProgress>> | undefined;
  for (const [email, role] of env.allowedEmails()) {
    const profile = profiles.find((p) => p.email === email);
    const prefs = { ...DEFAULT_PREFS[role], ...(profile?.reminder_prefs ?? {}) } as Profile["reminder_prefs"];
    try {
      // The student (and everyone else) gets the daily 3 PM update instead: see lib/daily.ts.
      if (role === "student") continue;

      // ---- parent ----
      if (prefs.alerts !== false) {
        const failed = must(await db().from("imports").select("*").eq("status", "failed").gte("created_at", `${addDays(ctx.today, -3)}T00:00:00Z`), "failed imports") as ImportRow[];
        const review = must(await db().from("question_sets").select("*").eq("needs_parent_review", true).neq("status", "ready").gte("created_at", `${addDays(ctx.today, -7)}T00:00:00Z`), "sets to review") as QuestionSetRow[];
        const status = ctx.blocked && ctx.blocked.code !== "pipeline_budget" ? { code: ctx.blocked.code, message: (await getLlmStatus())?.message ?? ctx.blocked.message } : await getLlmStatus();
        if (failed.length || review.length || status) {
          const r = await sendOnce({
            kind: "parent_alert",
            to: email,
            subject: status ? "Study Coach: tutor is paused" : "Study Coach needs a quick look",
            identity: [ctx.today, ...failed.map((f) => f.id).sort(), ...review.map((s) => s.id).sort(), status?.code ?? ""],
            body: createElement(ParentAlert, {
              failedImports: failed.map((f) => ({ when: prettyDate(f.import_date), error: f.error ?? "unknown error" })),
              setsToReview: review.map((s) => ({ title: s.title, note: s.review_note ?? "Needs review." })),
              apiProblem: status?.message ?? null,
              appUrl,
            }),
          });
          tally(r);
        }
      }
      if ((prefs.weekly_enabled ?? prefs.enabled) !== false && dow === (prefs.digest_day ?? 0)) {
        const student = profiles.find((p) => p.role === "student");
        upcoming ??= await weeklyDeadlines(ctx.today);
        if (student) progress ??= await parentProgress(student, ctx.today);
        const r = await sendOnce({
          kind: "parent_digest",
          to: email,
          subject: "Study Coach: weekly digest",
          identity: [isoWeek(ctx.today)],
          body: createElement(ParentDigest, {
            upcoming,
            progress,
            appUrl,
          }),
        });
        tally(r);
      }
    } catch (e) {
      result.errors.push(`${role} email: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}

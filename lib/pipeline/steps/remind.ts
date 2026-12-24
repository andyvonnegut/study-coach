import { createElement } from "react";
import { ParentAlert } from "@/emails/ParentAlert";
import { ParentDigest } from "@/emails/ParentDigest";
import { DEFAULT_PREFS } from "@/lib/auth";
import { addDays, isoWeek, prettyDate, weekday } from "@/lib/dates";
import { sendOnce } from "@/lib/email";
import { env } from "@/lib/env";
import { getLlmStatus } from "@/lib/llm";
import { classPerformance } from "@/lib/mastery";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ImportRow, Profile, QuestionSetRow, SessionRow } from "@/lib/types";
import type { StepContext, StepResult } from "../types";

import { isOpen } from "@/lib/homework";

export async function remindStep(ctx: StepContext): Promise<StepResult> {
  const result: StepResult = { counts: { sent: 0, already_sent: 0, skipped: 0, no_provider: 0, failed: 0 }, errors: [], more: false };
  const appUrl = env.appUrl();
  const profiles = must(await db().from("profiles").select("*"), "profiles") as Profile[];
  const classes = must(await db().from("classes").select("*").eq("active", true), "classes") as ClassRow[];
  const className = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const assignments = (must(await db().from("assignments").select("*").gte("due_date", addDays(ctx.today, -14)).lte("due_date", addDays(ctx.today, 7)).order("due_date"), "assignments") as AssignmentRow[])
    .filter((a) => classes.some((c) => c.id === a.class_id));
  const dow = weekday(ctx.today);
  const tally = (r: keyof StepResult["counts"] | string) => (result.counts[r] = (result.counts[r] ?? 0) + 1);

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
      if (prefs.enabled !== false && dow === (prefs.digest_day ?? 0)) {
        const student = profiles.find((p) => p.role === "student");
        const weekAgo = `${addDays(ctx.today, -7)}T00:00:00Z`;
        const sessions = student
          ? (must(await db().from("sessions").select("*").eq("student_id", student.id).eq("state", "finished").gte("finished_at", weekAgo).order("finished_at"), "sessions") as SessionRow[])
          : [];
        const sets = sessions.length ? (must(await db().from("question_sets").select("*").in("id", sessions.map((s) => s.set_id)), "sets") as QuestionSetRow[]) : [];
        const improving: string[] = [];
        const slipping: string[] = [];
        const mistakes: string[] = [];
        for (const c of classes) {
          const perf = await classPerformance(c.id, student?.id ?? null, weekAgo);
          for (const s of perf.skills) {
            if (!s.mastery?.last_practiced_at || s.mastery.last_practiced_at < weekAgo) continue;
            if (s.mastery.score >= 0.7) improving.push(`${s.name} (${c.name})`);
            else if (s.mastery.score < 0.45) slipping.push(`${s.name} (${c.name})`);
          }
          mistakes.push(...perf.misconceptions.slice(0, 3).map((m) => `${m.text} (${m.count}x, ${c.name})`));
        }
        const r = await sendOnce({
          kind: "parent_digest",
          to: email,
          subject: "Study Coach: weekly digest",
          identity: [isoWeek(ctx.today)],
          body: createElement(ParentDigest, {
            upcoming: assignments.filter((a) => isOpen(a, ctx.today) && a.due_date! >= ctx.today).map((a) => ({ title: a.title, className: className(a.class_id), due: prettyDate(a.due_date!) })),
            sessions: sessions.map((s) => ({
              title: sets.find((x) => x.id === s.set_id)?.title ?? "Practice",
              date: prettyDate((s.finished_at ?? s.started_at).slice(0, 10)),
              summary: s.summary?.text ?? "",
            })),
            improving,
            slipping,
            mistakes,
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

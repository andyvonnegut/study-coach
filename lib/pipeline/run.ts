import { normalizeStep } from "@/lib/schoolwork/process";
import { curriculumStep } from "@/lib/curriculum/notes";
import { localDate } from "@/lib/dates";
import { PIPELINE_STOP, classifyLlmError, friendlyLlmMessage, type LlmError } from "@/lib/llm-errors";
import { db, must } from "@/lib/supabase/admin";
import type { Profile } from "@/lib/types";
import { authorStep } from "./steps/author";
import { extractStep } from "./steps/extract";
import { planStep } from "./steps/plan";
import { pullStep } from "./steps/pull";
import { evaluateStep } from "@/lib/coach/evaluate";
import { sheetsStep } from "@/lib/coach/sheets";
import { refineStep } from "./steps/refine";
import { remindStep } from "./steps/remind";
import { verifyStep } from "./steps/verify";
import type { StepContext, StepName, StepResult } from "./types";

export type JobRun = {
  id: string;
  trigger: string;
  status: "running" | "done" | "partial" | "failed";
  steps: Partial<Record<StepName, StepResult>>;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};

const STEPS: { name: StepName; usesModel: boolean; run: (ctx: StepContext) => Promise<StepResult> }[] = [
  { name: "pull", usesModel: false, run: () => pullStep() },
  { name: "extract", usesModel: true, run: extractStep },
  // Homework that can be done in the app, and feedback on the student's own work, go first among the long steps: they have a deadline.
  { name: "sheets", usesModel: true, run: sheetsStep },
  { name: "evaluate", usesModel: true, run: evaluateStep },
  { name: "refine", usesModel: true, run: refineStep },
  { name: "normalize", usesModel: true, run: normalizeStep },
  { name: "plan", usesModel: false, run: planStep },
  { name: "author", usesModel: true, run: authorStep },
  { name: "verify", usesModel: true, run: verifyStep },
  // The parent's Curriculum page. Last among the model steps: nothing waits on it.
  { name: "curriculum", usesModel: true, run: curriculumStep },
  { name: "remind", usesModel: false, run: remindStep },
];

/**
 * The daily pipeline. Every step works from database state (pending imports,
 * draft sets, pending questions, unsent reminders), so it is safe to run twice
 * and a run that hits the time budget is simply continued by the next call.
 */
export async function runPipeline(trigger: "cron" | "manual" | "seed", opts: { budgetMs?: number; remind?: boolean } = {}): Promise<JobRun> {
  const started = Date.now();
  const budget = opts.budgetMs ?? 225_000;

  // Don't overlap with a run that is still going.
  const recent = must(await db().from("job_runs").select("*").eq("status", "running").order("started_at", { ascending: false }).limit(1), "job_runs") as JobRun[];
  if (recent[0] && Date.now() - Date.parse(recent[0].started_at) < 6 * 60_000) return recent[0];

  const run = must(await db().from("job_runs").insert({ trigger, status: "running", steps: {} }).select("*").single(), "job_runs insert") as JobRun;
  const profiles = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
  const timezone = profiles[0]?.timezone ?? "America/New_York";

  let blocked: LlmError | null = null;
  const ctx: StepContext = {
    today: localDate(timezone),
    timezone,
    studentId: profiles[0]?.id ?? null,
    gradeLevel: profiles[0]?.grade_level ?? null,
    outOfTime: () => Date.now() - started > budget,
    get blocked() {
      return blocked;
    },
    blockIfFatal(e) {
      const err = classifyLlmError(e);
      if (!PIPELINE_STOP.includes(err.code)) return false;
      blocked = err;
      return true;
    },
  };

  const steps: JobRun["steps"] = {};
  let more = false;
  let fatal: string | null = null;
  for (const step of STEPS) {
    if (step.name === "remind" && opts.remind === false) continue;
    if (step.usesModel && blocked) {
      steps[step.name] = { counts: {}, errors: ["skipped: Claude API unavailable"], more: true };
      more = true;
      continue;
    }
    // reminders always run, even when the budget is spent
    if (step.name !== "remind" && ctx.outOfTime()) {
      steps[step.name] = { counts: {}, errors: [], more: true };
      more = true;
      continue;
    }
    try {
      const r = await step.run(ctx);
      steps[step.name] = r;
      more = more || r.more;
    } catch (e) {
      if (!ctx.blockIfFatal(e)) fatal = `${step.name}: ${e instanceof Error ? e.message : String(e)}`;
      steps[step.name] = { counts: {}, errors: [e instanceof Error ? e.message : String(e)], more: true };
      more = true;
    }
    await db().from("job_runs").update({ steps }).eq("id", run.id);
  }

  const stopped = blocked as LlmError | null;
  // Using up the set-writing share is normal on a busy day, not a failure: the rest is written tomorrow.
  const soft = stopped?.code === "pipeline_budget";
  const error = fatal ?? (stopped ? friendlyLlmMessage(stopped.code, "parent") : null);
  const status: JobRun["status"] = fatal || (stopped && !soft) ? "failed" : more && !soft ? "partial" : "done";
  const finished = { status, steps, error, finished_at: new Date().toISOString() };
  await db().from("job_runs").update(finished).eq("id", run.id);
  return { ...run, ...finished };
}

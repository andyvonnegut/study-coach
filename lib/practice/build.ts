import { localDate } from "@/lib/dates";
import { env } from "@/lib/env";
import { classifyLlmError, PIPELINE_STOP } from "@/lib/llm-errors";
import { isWritten, MAX_ATTEMPTS, noteFailure, writeSet } from "@/lib/pipeline/steps/author";
import { finalizeSet, verifyPending } from "@/lib/pipeline/steps/verify";
import { db, must } from "@/lib/supabase/admin";
import type { Profile, QuestionSetRow } from "@/lib/types";
import { claimed, claimSet, releaseSet } from "./claim";
import { ensureOutlines } from "./outline";

/**
 * Writing and checking a set takes longer than one server call may run, so it
 * is done in stages that each leave their work in the database: read the
 * lessons (a long review only), write the parts, check the questions, decide
 * whether the set can be shown. Any call picks up where the last one stopped.
 */

/** A call may run 300 s. Writing alone can take 280 s, so it only starts in a call that is fresh. */
const FRESH_MS = 15_000;
/** No new batch of checks starts after this: one batch can take a minute or two. */
const CHECK_UNTIL_MS = 200_000;
/** Server calls one set may use before it is left to the daily pipeline. */
export const MAX_ROUNDS = 12;

export type BuildResult = "busy" | "done" | "more" | "failed";

export async function buildSet(setId: string, now: () => number = Date.now): Promise<BuildResult> {
  const started = now();
  if (!(await claimSet(setId))) return "busy";
  try {
    let set = (await db().from("question_sets").select("*").eq("id", setId).maybeSingle()).data as QuestionSetRow | null;
    if (!set || set.status !== "draft") return "done";
    if (set.build) {
      set = { ...set, build: { ...set.build, rounds: (set.build.rounds ?? 0) + 1 } };
      await db().from("question_sets").update({ build: set.build }).eq("id", setId);
    }
    const students = must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[];
    const ctx = { today: localDate(students[0]?.timezone ?? "America/New_York"), studentId: students[0]?.id ?? null, gradeLevel: students[0]?.grade_level ?? null };

    if (!(await isWritten(set))) {
      const outlines = await ensureOutlines(set, () => now() - started > CHECK_UNTIL_MS);
      if (outlines.left > 0 || now() - started > FRESH_MS) return "more";
      await writeSet(set, ctx);
      set = (await db().from("question_sets").select("*").eq("id", setId).maybeSingle()).data as QuestionSetRow | null;
      if (!set || set.status !== "draft") return "done";
    }

    let fatal: unknown = null;
    const checked = await verifyPending(set, {
      gradeLevel: ctx.gradeLevel,
      batch: 5,
      stop: () => now() - started > CHECK_UNTIL_MS,
      fatal: (e) => {
        if (!PIPELINE_STOP.includes(classifyLlmError(e).code)) return false;
        fatal = e;
        return true;
      },
    });
    if (fatal) throw fatal;
    if (checked.stopped) return "more";
    if (checked.errors.length) throw new Error(checked.errors[0]);
    const state = await finalizeSet(set);
    return state === "pending" ? "more" : "done";
  } catch (e) {
    console.error(e);
    await noteFailure(setId, e);
    return "failed";
  } finally {
    await releaseSet(setId);
  }
}

/** May a waiting page, or the end of the last call, start the next stage? */
export function mayContinue(set: Pick<QuestionSetRow, "status" | "build" | "building_since">, now: Date = new Date()): boolean {
  if (set.status !== "draft" || !set.build || claimed(set, now)) return false;
  if ((set.build.attempts ?? 0) >= MAX_ATTEMPTS || (set.build.rounds ?? 0) >= MAX_ROUNDS) return false;
  // after a failure, wait before trying again: the cause may be the account, not the set
  if (set.build.error && set.build.tried_at && now.getTime() - Date.parse(set.build.tried_at) < 10 * 60_000) return false;
  return true;
}

/** Ask the app to run the next stage in a server call of its own. False when the call could not be made. */
export async function kickBuild(setId: string): Promise<boolean> {
  try {
    const res = await fetch(`${env.appUrl()}/api/cron/build-set`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.cronSecret()}`, "content-type": "application/json" },
      body: JSON.stringify({ set: setId }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch (e) {
    // the waiting page and the daily pipeline also continue it
    console.error("start build:", e instanceof Error ? e.message : e);
    return false;
  }
}

/**
 * Run one stage, then have the next one started, so a set is finished whether
 * or not anyone keeps the page open.
 */
export async function buildAndContinue(setId: string): Promise<BuildResult> {
  const result = await buildSet(setId);
  if (result !== "more") return result;
  const set = (await db().from("question_sets").select("status, build, building_since").eq("id", setId).maybeSingle()).data as Pick<QuestionSetRow, "status" | "build" | "building_since"> | null;
  if (set && mayContinue(set)) await kickBuild(setId);
  return result;
}

/**
 * Start the next stage of sets that are waiting, each in a server call of its
 * own. Called around the daily pipeline, so a set whose chain of calls broke is
 * picked up at the next reading of Classroom, and a set planned for a new
 * lesson does not have to fit inside the pipeline's own time.
 */
export async function kickAwaiting(max = 3): Promise<number> {
  const drafts = must(await db().from("question_sets").select("id, status, build, building_since").eq("status", "draft").order("created_at"), "draft sets") as Pick<QuestionSetRow, "id" | "status" | "build" | "building_since">[];
  let started = 0;
  for (const set of drafts.filter((s) => mayContinue(s)).slice(0, max)) if (await kickBuild(set.id)) started++;
  return started;
}

/** Sets made from lessons that still need writing or checking, for the pipeline's "is there work" test. */
export async function setsAwaiting(): Promise<number> {
  const drafts = must(await db().from("question_sets").select("id, build, status").eq("status", "draft"), "draft sets") as Pick<QuestionSetRow, "id" | "build" | "status">[];
  return drafts.filter((s) => s.build && (s.build.attempts ?? 0) < MAX_ATTEMPTS).length;
}

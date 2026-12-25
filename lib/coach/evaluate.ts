import { attachmentBlocks, type ReviewFile } from "@/lib/classroom/review";
import { localDate } from "@/lib/dates";
import { callStructured, modelFor } from "@/lib/llm";
import { classifyLlmError, PIPELINE_STOP } from "@/lib/llm-errors";
import { latestContext } from "@/lib/pipeline/steps/refine";
import type { StepContext, StepResult } from "@/lib/pipeline/types";
import { workReviewPrompt } from "@/lib/prompts/coach";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, Profile } from "@/lib/types";
import { tidy } from "./guard";
import { inHand, workToEvaluate, type EvalPick } from "./pick";
import { WorkReviewSchema, type FeedbackState } from "./schema";

const NOTES_CHARS = 5000;

const asReview = (pick: EvalPick, files: ClassworkFileRow[]): ReviewFile[] => files.map((file) => ({ file, item: pick.item }));

async function markEvaluated(files: ClassworkFileRow[]): Promise<void> {
  if (!files.length) return;
  must(await db().from("classwork_files").update({ evaluated_at: new Date().toISOString(), evaluating_since: null }).in("id", files.map((f) => f.id)).select("id"), "mark evaluated");
}

/** Say this run is reading the work, unless another run said so first. A reading and the daily run can start seconds apart. */
async function claim(files: ClassworkFileRow[]): Promise<boolean> {
  const ids = files.map((f) => f.id);
  const now = must(await db().from("classwork_files").select("id, evaluating_since").in("id", ids), "claim check") as Pick<ClassworkFileRow, "id" | "evaluating_since">[];
  if (now.some((f) => inHand(f))) return false;
  must(await db().from("classwork_files").update({ evaluating_since: new Date().toISOString() }).in("id", ids).select("id"), "claim");
  return true;
}
const release = async (files: ClassworkFileRow[]) => {
  await db().from("classwork_files").update({ evaluating_since: null }).in("id", files.map((f) => f.id));
};

/** Read one piece of the student's work and store what to improve. */
export async function evaluateWork(pick: EvalPick, cls: Pick<ClassRow, "id" | "name">, ctx: Pick<StepContext, "gradeLevel">): Promise<FeedbackState | "unreadable" | "in_hand"> {
  if (!(await claim(pick.mine))) return "in_hand";
  try {
    return await readWork(pick, cls, ctx);
  } catch (e) {
    await release(pick.mine);
    throw e;
  }
}

async function readWork(pick: EvalPick, cls: Pick<ClassRow, "id" | "name">, ctx: Pick<StepContext, "gradeLevel">): Promise<FeedbackState | "unreadable"> {
  const given = await attachmentBlocks(asReview(pick, pick.given), { labels: pick.given.map((f, i) => `From the teacher, file ${i + 1}: "${f.title}"`) });
  const mine = await attachmentBlocks(asReview(pick, pick.mine), { labels: pick.mine.map((f, i) => `The student's own work, file ${i + 1}: "${f.title}"`) });
  if (!mine.sent.length) {
    // No copy could be opened: do not come back to it until the document changes.
    await markEvaluated(pick.mine);
    return "unreadable";
  }
  const notes = await latestContext(cls.id);
  const out = await callStructured({
    purpose: "work-review",
    tier: "author",
    promptVersion: workReviewPrompt.version,
    system: [{ type: "text", text: workReviewPrompt.system(ctx.gradeLevel), cache_control: { type: "ephemeral" } }],
    content: [
      ...given.blocks,
      ...mine.blocks,
      {
        type: "text",
        text: workReviewPrompt.build({
          className: cls.name,
          title: pick.item.title,
          instructions: pick.item.description,
          due: pick.item.due_date,
          status: pick.item.classroom_status,
          notes: notes ? JSON.stringify(notes.doc).slice(0, NOTES_CHARS) : "",
          given: given.sent.map((f) => `"${f.file.title}"`),
          mine: mine.sent.map((f) => `"${f.file.title}"`),
        }),
      },
    ],
    schema: WorkReviewSchema,
    effort: "medium",
    maxTokens: 6000,
    timeoutMs: 150_000,
  });
  // The student's document is a PDF here, so only the teacher's words are known text: any longer quotation goes.
  const { feedback } = tidy(out, [pick.item.title, pick.item.description]);
  const version = pick.mine.map((f) => f.source_modified_at ?? f.fetched_at).sort().pop() ?? null;
  must(
    await db()
      .from("work_feedback")
      .insert({
        classwork_id: pick.item.id,
        source: "file",
        version,
        state: out.state,
        level: out.state === "blank" ? null : out.level,
        grade_level: ctx.gradeLevel,
        feedback: out.state === "blank" ? { summary: feedback.summary, strengths: [], improve: [], unanswered: [] } : feedback,
        files: mine.sent.map((f) => ({ id: f.file.id, title: f.file.title })),
        model: modelFor("author"),
        prompt_version: workReviewPrompt.version,
      })
      .select("id"),
    "store feedback",
  );
  await markEvaluated(pick.mine);
  return out.state;
}

/** Pipeline step: feedback on what the student has attached in Classroom, before it is graded. */
export async function evaluateStep(ctx: StepContext): Promise<StepResult> {
  const result: StepResult = { counts: { read: 0, blank: 0, unreadable: 0 }, errors: [], more: false };
  const work = await workToEvaluate(ctx.today);
  if (work.waiting > 0) result.more = true;
  for (const pick of work.send) {
    if (ctx.outOfTime()) {
      result.more = true;
      break;
    }
    const cls = work.classes.find((c) => c.id === pick.item.class_id);
    if (!cls) continue;
    try {
      const state = await evaluateWork(pick, cls, ctx);
      if (state !== "in_hand") result.counts[state === "blank" ? "blank" : state === "unreadable" ? "unreadable" : "read"]++;
    } catch (e) {
      if (ctx.blockIfFatal(e)) {
        result.more = true;
        break;
      }
      result.errors.push(`${cls.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}

/**
 * Feedback outside the daily run: called when a collector has just delivered
 * fresh copies, so the student hears back the same afternoon. Kept short so it
 * always finishes inside one request.
 */
export async function evaluateNow(budgetMs = 120_000): Promise<StepResult> {
  const started = Date.now();
  const student = (must(await db().from("profiles").select("*").eq("role", "student").limit(1), "student") as Profile[])[0];
  const timezone = student?.timezone ?? "America/New_York";
  let stop = false;
  return evaluateStep({
    today: localDate(timezone),
    timezone,
    studentId: student?.id ?? null,
    gradeLevel: student?.grade_level ?? null,
    outOfTime: () => stop || Date.now() - started > budgetMs,
    blocked: null,
    blockIfFatal(e) {
      // out of credit, over the cap, a bad key: no point trying the next piece
      stop = PIPELINE_STOP.includes(classifyLlmError(e).code);
      return stop;
    },
  });
}

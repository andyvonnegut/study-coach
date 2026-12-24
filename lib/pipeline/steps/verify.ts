import { db, must } from "@/lib/supabase/admin";
import { callStructured } from "@/lib/llm";
import { repairPrompt } from "@/lib/prompts";
import { RepairSchema } from "@/lib/schemas";
import { authoredFromRows, draftFromAuthored, type QuestionDraft } from "@/lib/questions/authored";
import { checkQuestion } from "@/lib/questions/verify";
import type { QuestionRow, QuestionSecretsRow, QuestionSetRow, SkillRow } from "@/lib/types";
import type { StepContext, StepResult } from "../types";

export const MIN_VERIFIED = 6;

function draftFromRows(q: QuestionRow, s: QuestionSecretsRow, skill: string): QuestionDraft {
  return {
    skill,
    question: { difficulty: q.difficulty, type: q.type, prompt: q.prompt, options: q.options, figure: q.figure, draw_base: q.draw_base, is_spare: q.is_spare },
    secrets: {
      answer_key: s.answer_key, accepted_forms: s.accepted_forms, solution: s.solution, hints: s.hints,
      common_wrong: s.common_wrong, figure_represents: s.figure_represents, option_represents: s.option_represents,
    },
  };
}

/**
 * Verify one stored question. On failure the author gets the checker's notes
 * and one chance to repair; the repaired question is verified again. A second
 * failure drops the question (marked failed, with the reason kept).
 */
export async function verifyStoredQuestion(q: QuestionRow, s: QuestionSecretsRow, skill: string): Promise<"verified" | "repaired" | "failed"> {
  let draft = draftFromRows(q, s, skill);
  const first = await checkQuestion(draft);
  if (first.ok) {
    await db().from("questions").update({ verification_status: "verified" }).eq("id", q.id);
    await db().from("question_secrets").update({ verifier_notes: "Passed independent check." }).eq("question_id", q.id);
    return "verified";
  }

  let failNotes = first.notes;
  const repair = await callStructured({
    purpose: "repair",
    tier: "author",
    promptVersion: repairPrompt.version,
    system: [{ type: "text", text: repairPrompt.system, cache_control: { type: "ephemeral" } }],
    content: repairPrompt.build({ question: authoredFromRows(draft.question, draft.secrets, skill), notes: first.notes.join("\n") }),
    schema: RepairSchema,
    effort: "high",
    maxTokens: 12000,
    timeoutMs: 180_000,
  });
  if (repair.can_repair) {
    const rebuilt = draftFromAuthored({ ...repair.question, is_spare: q.is_spare });
    if (rebuilt.draft) {
      draft = rebuilt.draft;
      const second = await checkQuestion(draft);
      if (second.ok) {
        await db().from("questions").update({ ...draft.question, verification_status: "verified", prompt_version: repairPrompt.version }).eq("id", q.id);
        await db()
          .from("question_secrets")
          .update({ ...draft.secrets, verifier_notes: `Repaired once, then passed. First failure: ${first.notes.join("; ")}`.slice(0, 2000) })
          .eq("question_id", q.id);
        return "repaired";
      }
      failNotes = [...first.notes, "after repair:", ...second.notes];
    } else failNotes = [...first.notes, `repair was malformed: ${rebuilt.problems.join("; ")}`];
  } else failNotes = [...first.notes, "author could not repair it"];

  await db().from("questions").update({ verification_status: "failed" }).eq("id", q.id);
  await db().from("question_secrets").update({ verifier_notes: `Dropped: ${failNotes.join("; ")}`.slice(0, 2000) }).eq("question_id", q.id);
  return "failed";
}

/** Once nothing is pending, decide whether the set can be shown. */
export async function finalizeSet(set: QuestionSetRow): Promise<"ready" | "needs_review" | "pending"> {
  const questions = must(await db().from("questions").select("id, is_spare, verification_status").eq("set_id", set.id), "questions") as Pick<QuestionRow, "id" | "is_spare" | "verification_status">[];
  if (questions.length === 0 || questions.some((q) => q.verification_status === "pending")) return "pending";
  const verified = questions.filter((q) => !q.is_spare && q.verification_status === "verified").length;
  if (verified >= MIN_VERIFIED && !set.needs_parent_review) {
    await db().from("question_sets").update({ status: "ready" }).eq("id", set.id);
    return "ready";
  }
  const note =
    verified < MIN_VERIFIED
      ? `Only ${verified} question(s) passed verification (need ${MIN_VERIFIED}). Review, approve as is, or regenerate.`
      : set.review_note;
  await db().from("question_sets").update({ status: "verified", needs_parent_review: true, review_note: [set.review_note, verified < MIN_VERIFIED ? note : null].filter(Boolean).join(" ") || note }).eq("id", set.id);
  return "needs_review";
}

export async function verifyStep(ctx: StepContext): Promise<StepResult> {
  const sets = must(await db().from("question_sets").select("*").eq("status", "draft").order("target_date"), "draft sets") as QuestionSetRow[];
  const result: StepResult = { counts: { verified: 0, repaired: 0, failed: 0, sets_ready: 0, sets_need_review: 0 }, errors: [], more: false };
  outer: for (const set of sets) {
    const pending = must(await db().from("questions").select("*").eq("set_id", set.id).eq("verification_status", "pending").order("position"), "pending questions") as QuestionRow[];
    const skills = must(await db().from("skills").select("*").eq("class_id", set.class_id), "skills") as SkillRow[];
    // a few at a time: fast enough, gentle on rate limits
    for (let i = 0; i < pending.length; i += 3) {
      if (ctx.outOfTime() || ctx.blocked) {
        result.more = true;
        break outer;
      }
      const batch = pending.slice(i, i + 3);
      const outcomes = await Promise.allSettled(
        batch.map(async (q) => {
          const s = must(await db().from("question_secrets").select("*").eq("question_id", q.id).single(), "secrets") as QuestionSecretsRow;
          return verifyStoredQuestion(q, s, skills.find((k) => k.id === q.skill_id)?.name ?? "General");
        }),
      );
      for (let k = 0; k < outcomes.length; k++) {
        const o = outcomes[k];
        if (o.status === "fulfilled") result.counts[o.value]++;
        else if (!ctx.blockIfFatal(o.reason)) {
          // unexpected error: leave the question pending for the next run
          result.errors.push(`${set.title}: ${o.reason instanceof Error ? o.reason.message : String(o.reason)}`);
          result.more = true;
        }
      }
      if (ctx.blocked) {
        result.more = true;
        break outer;
      }
    }
    const state = await finalizeSet(set);
    if (state === "ready") result.counts.sets_ready++;
    if (state === "needs_review") result.counts.sets_need_review++;
  }
  return result;
}

import { db, must } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { callStructured, modelFor } from "@/lib/llm";
import { authorPrompt } from "@/lib/prompts";
import { AuthorSchema } from "@/lib/schemas";
import { classPerformance } from "@/lib/mastery";
import { draftFromAuthored, type QuestionDraft } from "@/lib/questions/authored";
import type Anthropic from "@anthropic-ai/sdk";
import { classifyLlmError, friendlyLlmMessage, PIPELINE_STOP } from "@/lib/llm-errors";
import { claimed, claimSet, releaseSet } from "@/lib/practice/claim";
import { ensureOutlines } from "@/lib/practice/outline";
import { partSource } from "@/lib/practice/source";
import type { AssignmentRow, ClassRow, ImportRow, QuestionRow, QuestionSetRow, SetBuild, SkillRow } from "@/lib/types";
import { latestContext } from "./refine";
import type { StepContext, StepResult } from "../types";

const MAX_EXCERPT = 8000;

export async function ensureSkill(classId: string, name: string, description = ""): Promise<SkillRow> {
  const all = must(await db().from("skills").select("*").eq("class_id", classId), "skills") as SkillRow[];
  const found = all.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  if (found) return found;
  return must(await db().from("skills").insert({ class_id: classId, name: name.trim(), description }).select("*").single(), "skill") as SkillRow;
}

export async function insertDraft(setId: string, classId: string, d: QuestionDraft, position: number, meta: { prompt_version: string; model: string }): Promise<string> {
  const skill = await ensureSkill(classId, d.skill);
  const row = must(
    await db().from("questions").insert({ set_id: setId, skill_id: skill.id, position, ...d.question, verification_status: "pending", ...meta }).select("id").single(),
    "insert question",
  ) as { id: string };
  must(await db().from("question_secrets").insert({ question_id: row.id, ...d.secrets }).select("question_id").single(), "insert secrets");
  return row.id;
}

/** A long review is written in parts; each part's questions sit in their own band of positions until the set is put in order. */
const BAND = 1000;
/** After this many failed tries a set made from lessons is put aside for a parent instead of being tried again. */
export const MAX_ATTEMPTS = 3;

/**
 * Write the questions for one planned (draft, empty) set, or for one part of a
 * set made from lessons.
 */
export async function authorSet(set: QuestionSetRow, ctx: Pick<StepContext, "today" | "studentId" | "gradeLevel">, part = 0): Promise<{ questions: number; dropped: string[] }> {
  const cls = must(await db().from("classes").select("*").eq("id", set.class_id).single(), "class") as ClassRow;
  const context = await latestContext(cls.id);
  const perf = await classPerformance(cls.id, ctx.studentId, null);

  let target: string;
  let blocks: Anthropic.ContentBlockParam[] = [];
  let attached = 0;
  const excerpts: string[] = [];
  const fromLessons = set.kind === "lesson" || set.kind === "mixed";
  if (fromLessons) {
    const source = await partSource(set, part, ctx.gradeLevel);
    target = source.target;
    blocks = source.blocks;
    attached = source.attached;
  } else if (set.assignment_id) {
    const a = must(await db().from("assignments").select("*").eq("id", set.assignment_id).single(), "assignment") as AssignmentRow;
    target = `${set.kind === "test_review" ? "Review for this test" : "Practice for this assignment"}:
Title: ${a.title}
Type: ${a.type}
Due: ${a.due_date ?? "unknown"}
Description: ${a.description || "(none given)"}`;
    if(a.schoolwork) excerpts.push(JSON.stringify({coverage:a.schoolwork.topics,requirements:a.schoolwork.requirements}));
    if (a.source_import_ids.length) {
      const imports = must(await db().from("imports").select("*").in("id", a.source_import_ids.slice(-3)), "imports") as ImportRow[];
      for (const imp of imports) {
        const raw = imp.raw_text ?? (imp.raw_json ? JSON.stringify(imp.raw_json) : "");
        if (raw) excerpts.push(raw.length > MAX_EXCERPT ? `${raw.slice(0, MAX_EXCERPT)}\n[... ${raw.length - MAX_EXCERPT} more characters not shown]` : raw);
      }
    }
  } else {
    target = `Spaced review of skills he is weak on: ${set.review_topic ?? "the weakest skills listed below"}. Mix them, weakest first.`;
  }

  const words = authorPrompt.build({
      today: ctx.today,
      gradeLevel: ctx.gradeLevel,
      className: cls.name,
      context: context?.doc ?? null,
      pinned: cls.pinned_facts,
      target,
      excerpts,
      skills: perf.skills.map((s) => ({ name: s.name, description: s.description, mastery: s.mastery?.score ?? null })),
      misconceptions: perf.misconceptions.map((m) => m.text),
      regenerateNote: set.regenerate_note,
      attached,
  });
  const out = await callStructured({
    setId: set.id,
    purpose: "author",
    tier: "author",
    promptVersion: authorPrompt.version,
    system: [{ type: "text", text: authorPrompt.system, cache_control: { type: "ephemeral" } }],
    content: blocks.length ? [...blocks, { type: "text", text: words }] : words,
    schema: AuthorSchema,
    effort: "high",
    maxTokens: 48000,
    timeoutMs: 280_000,
  });

  // skills first, so prerequisites can be linked
  const skillRows = new Map<string, SkillRow>();
  for (const s of out.skills) skillRows.set(s.name.toLowerCase(), await ensureSkill(cls.id, s.name, s.description));
  for (const s of out.skills) {
    const row = skillRows.get(s.name.toLowerCase())!;
    const prereq = s.prerequisites.map((p) => skillRows.get(p.toLowerCase())?.id).filter((id): id is string => Boolean(id) && id !== row.id);
    if (prereq.length && row.prerequisite_ids.length === 0) await db().from("skills").update({ prerequisite_ids: prereq }).eq("id", row.id);
  }

  const dropped: string[] = [];
  const drafts: QuestionDraft[] = [];
  for (const q of out.questions) {
    const { draft, problems } = draftFromAuthored(q);
    if (draft) drafts.push(draft);
    else dropped.push(`"${q.prompt.slice(0, 60)}": ${problems.join("; ")}`);
  }
  const mains = drafts.filter((d) => !d.question.is_spare).sort((a, b) => a.question.difficulty - b.question.difficulty);
  const spares = drafts.filter((d) => d.question.is_spare);
  const meta = { prompt_version: authorPrompt.version, model: modelFor("author") };
  let position = part * BAND;
  for (const d of [...mains, ...spares]) await insertDraft(set.id, cls.id, d, position++, meta);

  const patch: Partial<QuestionSetRow> & Record<string, unknown> = { context_version: context?.version ?? null, ...meta };
  if (set.build) {
    // A set made from lessons keeps its kind, and writeSet decides what an empty one means once every part is in.
    if (!out.understood) {
      patch.needs_parent_review = true;
      patch.review_note = out.parent_note ?? "The model could not tell what these lessons cover.";
    }
    await db().from("question_sets").update(patch).eq("id", set.id);
    return { questions: drafts.length, dropped };
  }
  if (!out.understood) {
    patch.kind = "diagnostic";
    patch.needs_parent_review = true;
    patch.review_note = out.parent_note ?? "The model could not tell what this assignment covers, so it wrote a short diagnostic set.";
  }
  if (drafts.length === 0) {
    patch.status = "retired";
    patch.needs_parent_review = true;
    patch.review_note = `Authoring produced no usable questions. ${dropped.slice(0, 3).join(" | ")}`;
  }
  await db().from("question_sets").update(patch).eq("id", set.id);
  return { questions: drafts.length, dropped };
}

/** Has every question of this set been written? */
export async function isWritten(set: QuestionSetRow): Promise<boolean> {
  if (set.build) return set.build.written === true;
  return (must(await db().from("questions").select("id").eq("set_id", set.id).limit(1), "questions") as unknown[]).length > 0;
}

/**
 * Write a set. One made from lessons is written part by part: a part is
 * recorded once its questions are stored, so a call that stops half way is
 * continued by the next one without writing any part twice.
 */
export async function writeSet(set: QuestionSetRow, ctx: Pick<StepContext, "today" | "studentId" | "gradeLevel">): Promise<{ questions: number; dropped: string[] }> {
  if (!set.build) return authorSet(set, ctx);
  const parts = Math.max(1, set.build.parts);
  const done = must(await db().from("question_set_parts").select("part, questions").eq("set_id", set.id), "set parts") as { part: number; questions: number }[];
  const missing = Array.from({ length: parts }, (_, i) => i).filter((p) => !done.some((d) => d.part === p));
  // what a part that died left behind
  for (const p of missing) await db().from("questions").delete().eq("set_id", set.id).gte("position", p * BAND).lt("position", (p + 1) * BAND);

  const dropped: string[] = [];
  const results = await Promise.allSettled(
    missing.map(async (p) => {
      const r = await authorSet(set, ctx, p);
      must(await db().from("question_set_parts").insert({ set_id: set.id, part: p, questions: r.questions }).select("part"), "record part");
      return r;
    }),
  );
  for (const r of results) if (r.status === "fulfilled") dropped.push(...r.value.dropped);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;

  // Every part is in: one order for the whole set, easy to hard, spares last.
  const rows = must(await db().from("questions").select("id, difficulty, is_spare, position").eq("set_id", set.id).order("position"), "questions") as Pick<QuestionRow, "id" | "difficulty" | "is_spare" | "position">[];
  const ordered = [...rows.filter((q) => !q.is_spare).sort((a, b) => a.difficulty - b.difficulty || a.position - b.position), ...rows.filter((q) => q.is_spare)];
  for (let i = 0; i < ordered.length; i += 10) {
    await Promise.all(ordered.slice(i, i + 10).map((q, k) => (q.position === i + k ? null : db().from("questions").update({ position: i + k }).eq("id", q.id))));
  }
  const build: SetBuild = { ...set.build, written: true, error: null };
  const patch: Record<string, unknown> = { build };
  if (rows.length === 0) {
    patch.status = "retired";
    patch.needs_parent_review = true;
    patch.review_note = `Authoring produced no usable questions. ${dropped.slice(0, 3).join(" | ")}`;
  }
  await db().from("question_sets").update(patch).eq("id", set.id);
  return { questions: rows.length, dropped };
}

/**
 * A set made from lessons that keeps failing is put aside for a parent, so it
 * is not paid for again and again. A problem with the account itself (no
 * credit, the month's cap, a busy service) is not the set's fault and is not counted.
 */
export async function noteFailure(setId: string, e: unknown): Promise<void> {
  const set = (await db().from("question_sets").select("*").eq("id", setId).maybeSingle()).data as QuestionSetRow | null;
  if (!set?.build) return;
  const err = classifyLlmError(e);
  const account = PIPELINE_STOP.includes(err.code) || err.code === "rate_limited" || err.code === "overloaded";
  const attempts = (set.build.attempts ?? 0) + (account ? 0 : 1);
  const message = account ? friendlyLlmMessage(err.code, "parent") : (e instanceof Error ? e.message : String(e)).slice(0, 300);
  const build: SetBuild = { ...set.build, attempts, error: message, tried_at: new Date().toISOString() };
  const patch: Record<string, unknown> = { build };
  if (attempts >= MAX_ATTEMPTS && set.status === "draft") {
    patch.status = "retired";
    patch.needs_parent_review = true;
    patch.review_note = `Writing this set failed ${attempts} times and was stopped. Last problem: ${message}`;
  }
  await db().from("question_sets").update(patch).eq("id", setId);
}

export async function authorStep(ctx: StepContext): Promise<StepResult> {
  const drafts = must(await db().from("question_sets").select("*").eq("status", "draft").order("target_date"), "draft sets") as QuestionSetRow[];
  const result: StepResult = { counts: { authored: 0, questions: 0, dropped: 0 }, errors: [], more: false };
  const cap = env.maxSetsPerRun();
  for (const set of drafts) {
    if (claimed(set)) continue; // being written for the student right now
    if (await isWritten(set)) continue; // already authored; verification will pick it up
    if (result.counts.authored >= cap || ctx.outOfTime()) {
      result.more = true;
      break;
    }
    if (!(await claimSet(set.id))) continue;
    try {
      if (set.build) {
        // Reading a long review's lessons takes time of its own: the writing waits for the next run.
        const outlines = await ensureOutlines(set, ctx.outOfTime);
        if (outlines.made > 0 || outlines.left > 0) {
          result.more = true;
          continue;
        }
      }
      const r = await writeSet(set, ctx);
      result.counts.authored++;
      result.counts.questions += r.questions;
      result.counts.dropped += r.dropped.length;
      for (const d of r.dropped) result.errors.push(`${set.title}: dropped at authoring: ${d}`);
    } catch (e) {
      await noteFailure(set.id, e);
      if (ctx.blockIfFatal(e)) {
        result.more = true;
        break;
      }
      result.errors.push(`${set.title}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      await releaseSet(set.id);
    }
  }
  return result;
}

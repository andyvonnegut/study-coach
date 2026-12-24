import { db, must } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { callStructured, modelFor } from "@/lib/llm";
import { authorPrompt } from "@/lib/prompts";
import { AuthorSchema } from "@/lib/schemas";
import { classPerformance } from "@/lib/mastery";
import { draftFromAuthored, type QuestionDraft } from "@/lib/questions/authored";
import type { AssignmentRow, ClassRow, ImportRow, QuestionSetRow, SkillRow } from "@/lib/types";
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

/** Write the questions for one planned (draft, empty) set. */
export async function authorSet(set: QuestionSetRow, ctx: Pick<StepContext, "today" | "studentId">): Promise<{ questions: number; dropped: string[] }> {
  const cls = must(await db().from("classes").select("*").eq("id", set.class_id).single(), "class") as ClassRow;
  const context = await latestContext(cls.id);
  const perf = await classPerformance(cls.id, ctx.studentId, null);

  let target: string;
  const excerpts: string[] = [];
  if (set.assignment_id) {
    const a = must(await db().from("assignments").select("*").eq("id", set.assignment_id).single(), "assignment") as AssignmentRow;
    target = `${set.kind === "test_review" ? "Review for this test" : "Practice for this assignment"}:
Title: ${a.title}
Type: ${a.type}
Due: ${a.due_date ?? "unknown"}
Description: ${a.description || "(none given)"}`;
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

  const out = await callStructured({
    purpose: "author",
    tier: "author",
    promptVersion: authorPrompt.version,
    system: [{ type: "text", text: authorPrompt.system, cache_control: { type: "ephemeral" } }],
    content: authorPrompt.build({
      today: ctx.today,
      className: cls.name,
      context: context?.doc ?? null,
      pinned: cls.pinned_facts,
      target,
      excerpts,
      skills: perf.skills.map((s) => ({ name: s.name, description: s.description, mastery: s.mastery?.score ?? null })),
      misconceptions: perf.misconceptions.map((m) => m.text),
      regenerateNote: set.regenerate_note,
    }),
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
  let position = 0;
  for (const d of [...mains, ...spares]) await insertDraft(set.id, cls.id, d, position++, meta);

  const patch: Partial<QuestionSetRow> & Record<string, unknown> = { context_version: context?.version ?? null, ...meta };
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

export async function authorStep(ctx: StepContext): Promise<StepResult> {
  const drafts = must(await db().from("question_sets").select("*").eq("status", "draft").order("target_date"), "draft sets") as QuestionSetRow[];
  const result: StepResult = { counts: { authored: 0, questions: 0, dropped: 0 }, errors: [], more: false };
  const cap = env.maxSetsPerRun();
  for (const set of drafts) {
    const existing = must(await db().from("questions").select("id").eq("set_id", set.id).limit(1), "questions") as unknown[];
    if (existing.length) continue; // already authored; verification will pick it up
    if (result.counts.authored >= cap || ctx.outOfTime()) {
      result.more = true;
      break;
    }
    try {
      const r = await authorSet(set, ctx);
      result.counts.authored++;
      result.counts.questions += r.questions;
      result.counts.dropped += r.dropped.length;
      for (const d of r.dropped) result.errors.push(`${set.title}: dropped at authoring: ${d}`);
    } catch (e) {
      if (ctx.blockIfFatal(e)) {
        result.more = true;
        break;
      }
      result.errors.push(`${set.title}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}

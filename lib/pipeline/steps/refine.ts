import { rememberFiles } from "@/lib/schoolwork/process";
import { batchSchema, instructions, version } from "@/lib/schoolwork/model";
import { db, must } from "@/lib/supabase/admin";
import { callStructured, modelFor } from "@/lib/llm";
import { refineContextPrompt } from "@/lib/prompts";
import { ContextRefineSchema } from "@/lib/schemas";
import { classPerformance } from "@/lib/mastery";
import { attachmentBlocks, describeFiles, filesToReview, markReviewed } from "@/lib/classroom/review";
import type { ClassContextRow, ClassRow, ImportRow } from "@/lib/types";
import type { StepContext, StepResult } from "../types";

const MAX_IMPORT_CHARS = 12_000;
/** Batches of attachments one class gets in one run. */
const MAX_ROUNDS = 6;

export async function latestContext(classId: string): Promise<ClassContextRow | null> {
  const { data } = await db().from("class_context").select("*").eq("class_id", classId).order("version", { ascending: false }).limit(1);
  return ((data ?? [])[0] as ClassContextRow | undefined) ?? null;
}

function importSummary(imp: ImportRow): string {
  const extraction = imp.extraction as { unit_info?: unknown; assignments?: { title: string; due_date: string | null }[] } | null;
  const raw = imp.raw_text ?? (imp.raw_json ? JSON.stringify(imp.raw_json) : "");
  const clipped = raw.length > MAX_IMPORT_CHARS ? `${raw.slice(0, MAX_IMPORT_CHARS)}\n[... ${raw.length - MAX_IMPORT_CHARS} more characters not shown]` : raw;
  return [
    extraction?.unit_info ? `Extracted unit info: ${JSON.stringify(extraction.unit_info)}` : "",
    extraction?.assignments?.length ? `Assignments: ${extraction.assignments.map((a) => `${a.title}${a.due_date ? ` (due ${a.due_date})` : ""}`).join("; ")}` : "",
    clipped ? `Raw text:\n${clipped}` : imp.file_paths.length ? "(uploaded file; see extracted info above)" : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export type RefineOutcome = { outcome: "created" | "unchanged" | "nothing_new"; filesWaiting: number };

/** Produce the next class_context version for one class, or nothing if nothing meaningful changed. */
export async function refineClass(cls: ClassRow, ctx: Pick<StepContext, "today" | "studentId">): Promise<RefineOutcome> {
  const prev = await latestContext(cls.id);
  const sinceCandidates = [prev?.created_at, (cls as ClassRow & { context_checked_at?: string | null }).context_checked_at].filter(Boolean) as string[];
  const since = sinceCandidates.sort().pop() ?? null;

  let q = db().from("imports").select("*").eq("class_id", cls.id).eq("status", "processed").order("processed_at").limit(20);
  if (since) q = q.gt("processed_at", since);
  // Only material that says something new about the class is worth rewriting the notes for.
  const imports = (must(await q, "new imports") as ImportRow[]).filter(
    (i) => (i.extraction as { change?: { context_changed?: boolean } } | null)?.change?.context_changed !== false,
  );
  const perf = await classPerformance(cls.id, ctx.studentId, since);
  const practiceChanged = perf.attemptsSince >= 3;
  // Board notes, study guides and worksheets the teacher attached in Classroom, each shown once.
  const picked = await filesToReview(cls.id, ctx.today);
  if (imports.length === 0 && !practiceChanged && picked.send.length === 0) return { outcome: "nothing_new", filesWaiting: 0 };
  const attached = await attachmentBlocks(picked.send);
  const prompt = refineContextPrompt.build({
    today: ctx.today,
    className: cls.name,
    previous: prev ? { ...prev.doc, unsure: prev.unsure } : null,
    pinned: cls.pinned_facts,
    imports: imports.map((i) => ({ date: i.import_date, summary: importSummary(i) })),
    performance: perf.text,
    attachments: describeFiles(attached.sent),
  });

  const withFiles = ContextRefineSchema.extend({ schoolwork: batchSchema });
  const out = await callStructured({
    purpose: "refine-context",
    tier: "author",
    promptVersion: attached.sent.length ? refineContextPrompt.version + version : refineContextPrompt.version,
    system: [{ type: "text", text: refineContextPrompt.system + (attached.sent.length ? "\nFor the schoolwork field only, use the numbered attachments as sources. " + instructions : ""), cache_control: { type: "ephemeral" } }],
    // files first, then the text that says what to do with them
    content: attached.blocks.length ? [...attached.blocks, { type: "text", text: prompt }] : prompt,
    schema: attached.sent.length ? withFiles : ContextRefineSchema,
    effort: "medium",
    // The notes for a class with a lot of material, plus the thinking before them, pass 8,000 tokens.
    maxTokens: 20_000,
    timeoutMs: attached.blocks.length ? 240_000 : 150_000,
  });
  if ("schoolwork" in out) await rememberFiles(attached.sent, batchSchema.parse(out.schoolwork), ctx.today);
  // Shown once, whatever the review made of them. A copy that could not be read is not offered again either.
  await markReviewed(picked.send);
  const done = (outcome: RefineOutcome["outcome"]): RefineOutcome => ({ outcome, filesWaiting: picked.waiting });

  const sameDoc = prev && JSON.stringify(prev.doc) === JSON.stringify(out.doc);
  if (!out.changed || sameDoc) {
    await db().from("classes").update({ context_checked_at: new Date().toISOString() }).eq("id", cls.id);
    return done("unchanged");
  }
  must(
    await db().from("class_context").insert({
      class_id: cls.id,
      version: (prev?.version ?? 0) + 1,
      doc: out.doc,
      pinned: cls.pinned_facts,
      unsure: out.unsure,
      change_note: out.change_note,
      trigger: (imports.length || attached.sent.length) && practiceChanged ? "imports+practice" : imports.length || attached.sent.length ? "imports" : "practice",
      prompt_version: refineContextPrompt.version,
      model: modelFor("author"),
    }).select("id").single(),
    "insert context",
  );
  return done("created");
}

export async function refineStep(ctx: StepContext): Promise<StepResult> {
  const classes = must(await db().from("classes").select("*").eq("active", true).order("name"), "classes") as ClassRow[];
  const result: StepResult = { counts: { created: 0, unchanged: 0, nothing_new: 0 }, errors: [], more: false };
  for (const cls of classes) {
    if (ctx.outOfTime()) {
      result.more = true;
      break;
    }
    try {
      // A class with a pile of attachments is read a batch at a time until the pile is gone or the run is out of time.
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const r = await refineClass(cls, ctx);
        result.counts[r.outcome]++;
        if (r.filesWaiting === 0) break;
        if (round === MAX_ROUNDS - 1 || ctx.outOfTime()) {
          result.more = true;
          break;
        }
      }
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

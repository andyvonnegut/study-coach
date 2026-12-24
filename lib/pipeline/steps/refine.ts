import { db, must } from "@/lib/supabase/admin";
import { callStructured, modelFor } from "@/lib/llm";
import { refineContextPrompt } from "@/lib/prompts";
import { ContextRefineSchema } from "@/lib/schemas";
import { classPerformance } from "@/lib/mastery";
import type { ClassContextRow, ClassRow, ImportRow } from "@/lib/types";
import type { StepContext, StepResult } from "../types";

const MAX_IMPORT_CHARS = 12_000;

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

/** Produce the next class_context version for one class, or nothing if nothing meaningful changed. */
export async function refineClass(cls: ClassRow, ctx: Pick<StepContext, "today" | "studentId">): Promise<"created" | "unchanged" | "nothing_new"> {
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
  if (imports.length === 0 && !practiceChanged) return "nothing_new";

  const out = await callStructured({
    purpose: "refine-context",
    tier: "author",
    promptVersion: refineContextPrompt.version,
    system: [{ type: "text", text: refineContextPrompt.system, cache_control: { type: "ephemeral" } }],
    content: refineContextPrompt.build({
      today: ctx.today,
      className: cls.name,
      previous: prev ? { ...prev.doc, unsure: prev.unsure } : null,
      pinned: cls.pinned_facts,
      imports: imports.map((i) => ({ date: i.import_date, summary: importSummary(i) })),
      performance: perf.text,
    }),
    schema: ContextRefineSchema,
    effort: "medium",
    maxTokens: 8000,
    timeoutMs: 150_000,
  });

  const sameDoc = prev && JSON.stringify(prev.doc) === JSON.stringify(out.doc);
  if (!out.changed || sameDoc) {
    await db().from("classes").update({ context_checked_at: new Date().toISOString() }).eq("id", cls.id);
    return "unchanged";
  }
  must(
    await db().from("class_context").insert({
      class_id: cls.id,
      version: (prev?.version ?? 0) + 1,
      doc: out.doc,
      pinned: cls.pinned_facts,
      unsure: out.unsure,
      change_note: out.change_note,
      trigger: imports.length && practiceChanged ? "imports+practice" : imports.length ? "imports" : "practice",
      prompt_version: refineContextPrompt.version,
      model: modelFor("author"),
    }).select("id").single(),
    "insert context",
  );
  return "created";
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
      result.counts[await refineClass(cls, ctx)]++;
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

import type Anthropic from "@anthropic-ai/sdk";
import { BUCKET, db, must } from "@/lib/supabase/admin";
import { callStructured } from "@/lib/llm";
import { extractPrompt } from "@/lib/prompts";
import { ExtractionSchema, type ExtractedAssignment, type Extraction } from "@/lib/schemas";
import { ensureClass, listClasses } from "@/lib/ingest";
import { upsertAssignments } from "@/lib/ingest/assignments";
import { normTitle } from "@/lib/ingest/dedupe";
import { SOURCES } from "@/lib/ingest/registry";
import { gdocAssignments } from "@/lib/ingest/sources/gdoc";
import type { AssignmentRow, ImportRow } from "@/lib/types";
import type { StepContext, StepResult } from "../types";

const EMPTY_UNIT: Extraction["unit_info"] = {
  current_unit: null, topics: [], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [],
};

async function fileBlocks(paths: string[]): Promise<Anthropic.ContentBlockParam[]> {
  const blocks: Anthropic.ContentBlockParam[] = [];
  for (const path of paths) {
    const { data, error } = await db().storage.from(BUCKET).download(path);
    if (error || !data) throw new Error(`could not read uploaded file ${path}`);
    const base64 = Buffer.from(await data.arrayBuffer()).toString("base64");
    const ext = path.split(".").pop()?.toLowerCase();
    if (ext === "pdf") {
      blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } });
    } else {
      const media = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
      blocks.push({ type: "image", source: { type: "base64", media_type: media, data: base64 } });
    }
  }
  return blocks;
}

export type ProcessResult = { status: ImportRow["status"]; assignments: AssignmentRow[]; extraction: Extraction | null; error?: string };

/** Turn one raw import into normalized assignments. Imported text is data only. */
export async function processImport(imp: ImportRow, today: string): Promise<ProcessResult> {
  const classes = await listClasses();
  const own = imp.class_id ? classes.find((c) => c.id === imp.class_id) ?? null : null;
  if (own && !own.active) {
    await db().from("imports").update({ status: "skipped", error: null }).eq("id", imp.id);
    return { status: "skipped", assignments: [], extraction: null };
  }

  const source = SOURCES[imp.source];
  const structured = imp.source === "gdoc" ? gdocAssignments(imp) : source.structured?.(imp) ?? null;
  const text = (source.modelText ? source.modelText(imp) : imp.raw_text ?? "").trim();
  const hasFiles = imp.file_paths.length > 0;
  const needsModel = hasFiles || (imp.source === "gdoc" ? text.length > 40 : structured === null && text.length > 0);

  let extraction: Extraction = { class_name: own?.name ?? null, assignments: [], unit_info: EMPTY_UNIT, contained_instructions: false };
  if (needsModel) {
    const content: Anthropic.ContentBlockParam[] = [
      ...(await fileBlocks(imp.file_paths)),
      {
        type: "text",
        text: extractPrompt.build({ today, classNames: classes.map((c) => c.name), knownClass: own?.name ?? null, text: text || "(see the attached file)" }),
      },
    ];
    extraction = await callStructured({
      purpose: "extract",
      tier: "light",
      promptVersion: extractPrompt.version,
      system: [{ type: "text", text: extractPrompt.system, cache_control: { type: "ephemeral" } }],
      content,
      schema: ExtractionSchema,
      effort: "low",
      maxTokens: 8000,
      timeoutMs: 90_000,
    });
  }

  // Structured items win over the model's reading of the same title.
  const merged = new Map<string, ExtractedAssignment>();
  for (const a of extraction.assignments) merged.set(normTitle(a.title), a);
  for (const a of structured ?? []) merged.set(normTitle(a.title), a);

  const byClass = new Map<string, ExtractedAssignment[]>();
  let unresolved = 0;
  for (const a of merged.values()) {
    const name = own?.name ?? a.class_name ?? extraction.class_name;
    if (!name) {
      unresolved++;
      continue;
    }
    byClass.set(name, [...(byClass.get(name) ?? []), a]);
  }

  const rows: AssignmentRow[] = [];
  let singleClassId = imp.class_id;
  for (const [name, items] of byClass) {
    const cls = own ?? (await ensureClass(name));
    if (byClass.size === 1) singleClassId = cls.id;
    rows.push(...(await upsertAssignments(cls.id, items, imp.id)).rows);
  }
  if (!singleClassId && extraction.class_name && byClass.size === 0) {
    singleClassId = (await ensureClass(extraction.class_name)).id;
  }

  const failed = merged.size > 0 && rows.length === 0 && unresolved > 0;
  const error = failed
    ? "Could not tell which class this is for. Pick a class and reprocess."
    : unresolved > 0
      ? `${unresolved} item(s) had no recognizable class and were left out.`
      : null;
  await db()
    .from("imports")
    .update({
      status: failed ? "failed" : "processed",
      error,
      class_id: singleClassId,
      extraction: { ...extraction, assignments: [...merged.values()] },
      prompt_version: needsModel ? extractPrompt.version : "structured",
      processed_at: new Date().toISOString(),
    })
    .eq("id", imp.id);
  return { status: failed ? "failed" : "processed", assignments: rows, extraction, error: error ?? undefined };
}

export async function extractStep(ctx: StepContext): Promise<StepResult> {
  const pending = must(
    await db().from("imports").select("*").eq("status", "pending").order("created_at").limit(200),
    "pending imports",
  ) as ImportRow[];
  const result: StepResult = { counts: { processed: 0, skipped: 0, failed: 0, assignments: 0 }, errors: [], more: false };
  for (const imp of pending) {
    if (ctx.outOfTime()) {
      result.more = true;
      break;
    }
    try {
      const r = await processImport(imp, ctx.today);
      result.counts[r.status === "pending" ? "processed" : r.status]++;
      result.counts.assignments += r.assignments.length;
      if (r.status === "failed" && r.error) result.errors.push(`import ${imp.id.slice(0, 8)}: ${r.error}`);
    } catch (e) {
      if (ctx.blockIfFatal(e)) {
        result.more = true;
        break;
      }
      const message = e instanceof Error ? e.message : String(e);
      await db().from("imports").update({ status: "failed", error: message.slice(0, 500) }).eq("id", imp.id);
      result.counts.failed++;
      result.errors.push(`import ${imp.id.slice(0, 8)}: ${message}`);
    }
  }
  return result;
}

import type Anthropic from "@anthropic-ai/sdk";
import { BUCKET, db, must } from "@/lib/supabase/admin";
import { callStructured } from "@/lib/llm";
import { extractPrompt } from "@/lib/prompts";
import { ExtractionSchema, type Extraction } from "@/lib/schemas";
import { ensureClass, listClasses } from "@/lib/ingest";
import { upsertAssignments } from "@/lib/ingest/assignments";
import { judgeChanges, recordClassDay } from "@/lib/ingest/changes";
import type { IncomingAssignment } from "@/lib/ingest/types";
import { identifiesAssignment, normTitle } from "@/lib/ingest/dedupe";
import { itemsOnRecord, linkedItem } from "@/lib/classroom/sync";
import { SOURCES } from "@/lib/ingest/registry";
import { gdocAssignments } from "@/lib/ingest/sources/gdoc";
import type { AssignmentRow, ClassRow, ImportRow } from "@/lib/types";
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

/** The non-assignment text of the class's most recent earlier Google Doc import, to compare today's against. */
async function previousDocText(imp: ImportRow): Promise<string | null> {
  if (!imp.class_id) return null;
  const others = must(
    await db().from("imports").select("*").eq("class_id", imp.class_id).eq("source", "gdoc").neq("id", imp.id).order("import_date", { ascending: false }).limit(8),
    "previous imports",
  ) as ImportRow[];
  const earlier = others
    .filter((o) => o.import_date < imp.import_date || (o.import_date === imp.import_date && o.created_at < imp.created_at))
    .sort((x, y) => (x.import_date === y.import_date ? y.created_at.localeCompare(x.created_at) : y.import_date.localeCompare(x.import_date)));
  return earlier[0] ? (SOURCES.gdoc.modelText?.(earlier[0]) ?? "").trim() : null;
}

/**
 * Turn one raw import into normalized assignments, adding only what is new
 * compared with what is already on record. Imported text is data only.
 */
export async function processImport(imp: ImportRow, today: string): Promise<ProcessResult> {
  const classes = await listClasses();
  const own = imp.class_id ? classes.find((c) => c.id === imp.class_id) ?? null : null;
  // Homework is tracked for every class. A class switched off for practice gets no model calls and no class notes.
  const allowModel = !own || own.active;

  const source = SOURCES[imp.source];
  const structured: IncomingAssignment[] | null = imp.source === "gdoc" ? gdocAssignments(imp) : source.structured?.(imp) ?? null;
  const text = (source.modelText ? source.modelText(imp) : imp.raw_text ?? "").trim();
  const hasFiles = imp.file_paths.length > 0;
  // For the daily doc, "other" class text (announcements, materials, notes) is compared with the previous day's.
  const docText = imp.source === "gdoc" && own ? { previous: await previousDocText(imp), today: text } : null;
  const otherTextIsNew = !docText || docText.previous !== docText.today;
  const needsModel = allowModel && (hasFiles || (imp.source === "gdoc" ? text.length > 40 && otherTextIsNew : structured === null && text.length > 0));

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
  const merged = new Map<string, IncomingAssignment>();
  for (const a of extraction.assignments) merged.set(normTitle(a.title), a);
  for (const a of structured ?? []) {
    merged.delete(normTitle(a.title));
    // two different Classroom items can share a title: keep both
    merged.set(a.source_url ? `${normTitle(a.title)}|${a.source_url}` : normTitle(a.title), a);
  }

  const byClass = new Map<string, IncomingAssignment[]>();
  let unresolved = 0;
  for (const a of merged.values()) {
    const name = own?.name ?? a.class_name ?? extraction.class_name;
    if (!name) {
      unresolved++;
      continue;
    }
    byClass.set(name, [...(byClass.get(name) ?? []), a]);
  }

  const groups: [ClassRow, IncomingAssignment[]][] = [];
  for (const [name, items] of byClass) groups.push([own ?? (await ensureClass(name)), items]);
  if (own && groups.length === 0) groups.push([own, []]); // nothing to do today, but the day is still compared and recorded

  const rows: AssignmentRow[] = [];
  let singleClassId = imp.class_id;
  const change = { context_changed: false, created: 0, updated: 0, unchanged: 0, summary: "", judged: false };
  for (const [cls, items] of groups) {
    if (groups.length === 1) singleClassId = cls.id;
    const mine = cls.id === own?.id ? docText : null;
    // Items with their own Classroom link are settled by rule and recorded first, so that looser
    // mentions of the same work (a course summary, a weekly agenda) are compared against them too.
    // An item the Classroom collector has on record is left to it: the collector's record says what the
    // item is and whether it is homework, and two sources rewording one row would log a change every time.
    const onRecord = await itemsOnRecord(cls.id);
    const theirs = (i: IncomingAssignment) => { const id = linkedItem(i.source_url); return id !== null && onRecord.has(id); };
    const deferred = items.filter(theirs).length;
    const linked = items.filter((i) => identifiesAssignment(i.source_url) && !theirs(i));
    const loose = items.filter((i) => !identifiesAssignment(i.source_url) && !theirs(i));
    const first = await upsertAssignments(cls.id, linked, imp.id, { day: imp.import_date });
    const verdict = await judgeChanges({ cls, items: loose, text: mine, allowModel });
    const second = await upsertAssignments(cls.id, loose, imp.id, { day: imp.import_date, sameAs: verdict.sameAs });
    const r = { rows: [...first.rows, ...second.rows], created: first.created + second.created, updated: first.updated + second.updated, unchanged: first.unchanged + second.unchanged + deferred };
    rows.push(...r.rows);
    // No judgement: a first look at a class, or anything a parent dropped in by hand, counts as new information;
    // doc text identical to the previous day's does not.
    const byDefault = mine ? mine.previous === null && mine.today.length > 0 : true;
    const contextChanged = (verdict.contextChanged ?? byDefault) || r.created > 0;
    await recordClassDay({ classId: cls.id, day: imp.import_date, created: r.created, updated: r.updated, unchanged: r.unchanged, contextChanged, summary: verdict.contextChanged ? verdict.summary : "" });
    change.context_changed ||= contextChanged;
    change.created += r.created;
    change.updated += r.updated;
    change.unchanged += r.unchanged;
    if (verdict.contextChanged) change.summary ||= verdict.summary;
    change.judged ||= verdict.usedModel;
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
      extraction: { ...extraction, assignments: [...merged.values()], change },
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

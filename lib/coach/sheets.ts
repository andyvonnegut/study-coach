import { attachmentBlocks } from "@/lib/classroom/review";
import { addDays } from "@/lib/dates";
import { fileKeyOf } from "@/lib/ingest/classwork";
import { callStructured, modelFor } from "@/lib/llm";
import type { StepContext, StepResult } from "@/lib/pipeline/types";
import { sheetExtractPrompt } from "@/lib/prompts/coach";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFile, ClassworkFileRow, ClassworkRow } from "@/lib/types";
import { SheetSchema, type HomeworkAnswerRow, type HomeworkQuestionRow, type HomeworkSheetRow } from "./schema";

/**
 * Homework done inside the app. A Google Doc the student was given (their own
 * copy, stored as a PDF) is read once for its questions. The student types the
 * answers here, has them checked, and pastes them into the document.
 */

/** Worksheets read in one run. */
export const SHEETS_PER_RUN = 4;
const MAX_BYTES = 8_000_000;
const PASSAGE_CHARS = 9000;
const RECENT_DAYS = 14;
const UNDATED_DAYS = 30;

export type SheetPick = { item: ClassworkRow; doc: ClassworkFile; file: ClassworkFileRow };

const isDoc = (f: ClassworkFile) => /docs\.google\.com\/document\//.test(f.url);
const open = (status: string | null) => !status || /assigned|missing/i.test(status);

/** Which documents to read next: work still open, and not too old unless Classroom shows it as missing. Pure. */
export function pickSheets(rows: ClassworkRow[], files: ClassworkFileRow[], have: Pick<HomeworkSheetRow, "classwork_id" | "doc_url">[], today: string): { send: SheetPick[]; waiting: number } {
  const done = new Set(have.map((h) => `${h.classwork_id}|${fileKeyOf(h.doc_url)}`));
  const picks: SheetPick[] = [];
  for (const item of rows) {
    if (item.removed_at || item.kind === "material" || item.kind === "announcement" || !open(item.classroom_status)) continue;
    const current = item.due_date ? item.due_date >= addDays(today, -RECENT_DAYS) : (item.posted_date ?? item.first_seen) >= addDays(today, -UNDATED_DAYS);
    // Work Classroom shows as missing can still be handed in, however old it is.
    const missing = /missing/i.test(item.classroom_status ?? "");
    if (!current && !missing) continue;
    for (const doc of item.submitted.filter(isDoc)) {
      if (done.has(`${item.id}|${fileKeyOf(doc.url)}`)) continue;
      const file = files.find((f) => f.classwork_id === item.id && fileKeyOf(f.url) === fileKeyOf(doc.url));
      if (!file || file.content_type !== "application/pdf" || (file.bytes ?? 0) > MAX_BYTES) continue;
      picks.push({ item, doc, file });
    }
  }
  // soonest due first; undated and overdue after
  picks.sort((a, b) => Number((a.item.due_date ?? "") < today) - Number((b.item.due_date ?? "") < today) || (a.item.due_date ?? "9999").localeCompare(b.item.due_date ?? "9999") || a.item.title.localeCompare(b.item.title));
  return { send: picks.slice(0, SHEETS_PER_RUN), waiting: Math.max(0, picks.length - SHEETS_PER_RUN) };
}

export async function sheetsToRead(today: string): Promise<{ send: SheetPick[]; waiting: number; classes: ClassRow[] }> {
  const classes = must(await db().from("classes").select("*").eq("active", true), "classes") as ClassRow[];
  if (!classes.length) return { send: [], waiting: 0, classes };
  const rows = (must(await db().from("classwork").select("*").in("class_id", classes.map((c) => c.id)).is("removed_at", null), "classwork") as ClassworkRow[]).filter((r) => (r.submitted ?? []).some(isDoc) && open(r.classroom_status));
  if (!rows.length) return { send: [], waiting: 0, classes };
  const ids = rows.map((r) => r.id);
  const files: ClassworkFileRow[] = [];
  const have: Pick<HomeworkSheetRow, "classwork_id" | "doc_url">[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    files.push(...(must(await db().from("classwork_files").select("*").in("classwork_id", ids.slice(i, i + 200)), "classwork files") as ClassworkFileRow[]));
    have.push(...(must(await db().from("homework_sheets").select("classwork_id, doc_url").in("classwork_id", ids.slice(i, i + 200)), "sheets") as Pick<HomeworkSheetRow, "classwork_id" | "doc_url">[]));
  }
  return { ...pickSheets(rows, files, have, today), classes };
}

export async function sheetsAwaiting(today: string): Promise<number> {
  const s = await sheetsToRead(today);
  return s.send.length + s.waiting;
}

/** Read one document for its questions and store them. The student's own typing in it becomes their starting answers. */
export async function readSheet(pick: SheetPick, cls: Pick<ClassRow, "id" | "name">, studentId: string | null): Promise<"ready" | "unsuitable" | "unreadable"> {
  const label = `"${pick.file.title}"`;
  const attached = await attachmentBlocks([{ file: pick.file, item: pick.item }], { labels: [`The worksheet: ${label}`] });
  if (!attached.sent.length) return "unreadable";
  const out = await callStructured({
    purpose: "sheet-extract",
    tier: "author",
    promptVersion: sheetExtractPrompt.version,
    system: [{ type: "text", text: sheetExtractPrompt.system, cache_control: { type: "ephemeral" } }],
    content: [...attached.blocks, { type: "text", text: sheetExtractPrompt.build({ className: cls.name, title: pick.item.title, instructions: pick.item.description, file: label }) }],
    schema: SheetSchema,
    effort: "low",
    maxTokens: 12_000,
    timeoutMs: 150_000,
  });
  const questions = out.questions.filter((q) => q.prompt.trim()).slice(0, 60);
  const answerable = questions.filter((q) => !q.in_doc_only);
  const ready = out.suitable && answerable.length > 0;
  const sheet = must(
    await db()
      .from("homework_sheets")
      .insert({
        classwork_id: pick.item.id,
        file_id: pick.file.id,
        doc_url: pick.doc.url,
        status: ready ? "ready" : "unsuitable",
        title: out.title.trim().slice(0, 300) || pick.item.title,
        instructions: out.instructions.trim().slice(0, 4000),
        passage: out.passage.trim().slice(0, PASSAGE_CHARS),
        reason: ready ? null : out.reason.trim().slice(0, 300) || "Nothing here can be answered by typing.",
        model: modelFor("author"),
        prompt_version: sheetExtractPrompt.version,
      })
      .select("*")
      .single(),
    "store sheet",
  ) as HomeworkSheetRow;
  if (!ready) return "unsuitable";
  for (const [position, q] of questions.entries()) {
    const row = must(
      await db()
        .from("homework_questions")
        .insert({ sheet_id: sheet.id, position, label: q.label.trim().slice(0, 40), prompt: q.prompt.trim().slice(0, 4000), kind: q.kind, options: q.kind === "multiple_choice" ? q.options.map((o) => o.trim()).filter(Boolean).slice(0, 10) : [], in_doc_only: q.in_doc_only })
        .select("id")
        .single(),
      "store question",
    ) as Pick<HomeworkQuestionRow, "id">;
    const typed = q.existing_answer.trim();
    if (typed && studentId && !q.in_doc_only) {
      must(await db().from("homework_answers").insert({ question_id: row.id, student_id: studentId, text: typed.slice(0, ANSWER_CHARS), checks: 0, updated_at: new Date().toISOString() }).select("question_id"), "store starting answer");
    }
  }
  return "ready";
}

/** Pipeline step: turn newly assigned Google Docs into worksheets that can be done in the app. */
export async function sheetsStep(ctx: StepContext): Promise<StepResult> {
  const result: StepResult = { counts: { ready: 0, unsuitable: 0, unreadable: 0 }, errors: [], more: false };
  const work = await sheetsToRead(ctx.today);
  if (work.waiting > 0) result.more = true;
  for (const pick of work.send) {
    if (ctx.outOfTime()) {
      result.more = true;
      break;
    }
    const cls = work.classes.find((c) => c.id === pick.item.class_id);
    if (!cls) continue;
    try {
      result.counts[await readSheet(pick, cls, ctx.studentId)]++;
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

// ---------- what the pages read ----------

export const ANSWER_CHARS = 8000;

/** The worksheets that can be done here for each classwork item, by item id. An assignment can hand out several documents. */
export async function readySheets(classworkIds: string[]): Promise<Map<string, HomeworkSheetRow[]>> {
  const out = new Map<string, HomeworkSheetRow[]>();
  for (let i = 0; i < classworkIds.length; i += 200) {
    const rows = must(await db().from("homework_sheets").select("*").in("classwork_id", classworkIds.slice(i, i + 200)).eq("status", "ready").order("created_at"), "sheets") as HomeworkSheetRow[];
    for (const r of rows) out.set(r.classwork_id, [...(out.get(r.classwork_id) ?? []), r]);
  }
  return out;
}

/** Every worksheet that can be done here on work Classroom still shows as open, with its classwork item. */
export async function openSheets(): Promise<{ sheet: HomeworkSheetRow; item: ClassworkRow }[]> {
  const sheets = must(await db().from("homework_sheets").select("*").eq("status", "ready").order("created_at"), "sheets") as HomeworkSheetRow[];
  if (!sheets.length) return [];
  const items = must(await db().from("classwork").select("*").in("id", [...new Set(sheets.map((s) => s.classwork_id))]).is("removed_at", null), "classwork") as ClassworkRow[];
  return sheets.flatMap((sheet) => {
    const item = items.find((i) => i.id === sheet.classwork_id);
    return item && open(item.classroom_status) ? [{ sheet, item }] : [];
  });
}

export type SheetView = { sheet: HomeworkSheetRow; questions: (HomeworkQuestionRow & { answer: string; checks: number })[] };

export async function sheetView(sheetId: string, studentId: string | null): Promise<SheetView | null> {
  const sheet = ((await db().from("homework_sheets").select("*").eq("id", sheetId).eq("status", "ready").maybeSingle()).data as HomeworkSheetRow | null) ?? null;
  if (!sheet) return null;
  const questions = must(await db().from("homework_questions").select("*").eq("sheet_id", sheet.id).order("position"), "questions") as HomeworkQuestionRow[];
  const answers = studentId && questions.length ? (must(await db().from("homework_answers").select("*").eq("student_id", studentId).in("question_id", questions.map((q) => q.id)), "answers") as HomeworkAnswerRow[]) : [];
  return { sheet, questions: questions.map((q) => ({ ...q, answer: answers.find((a) => a.question_id === q.id)?.text ?? "", checks: answers.find((a) => a.question_id === q.id)?.checks ?? 0 })) };
}

/** Keep the student's draft. The question must be on a worksheet that is open for work. */
export async function saveAnswer(studentId: string, questionId: string, text: string): Promise<HomeworkAnswerRow | null> {
  const q = ((await db().from("homework_questions").select("id, sheet_id, in_doc_only").eq("id", questionId).maybeSingle()).data as Pick<HomeworkQuestionRow, "id" | "sheet_id" | "in_doc_only"> | null) ?? null;
  if (!q || q.in_doc_only) return null;
  const clean = text.slice(0, ANSWER_CHARS);
  const now = new Date().toISOString();
  const had = must(await db().from("homework_answers").select("*").eq("question_id", questionId).eq("student_id", studentId), "answer") as HomeworkAnswerRow[];
  if (had[0]) {
    if (had[0].text === clean) return had[0];
    return (must(await db().from("homework_answers").update({ text: clean, updated_at: now }).eq("question_id", questionId).eq("student_id", studentId).select("*"), "save answer") as HomeworkAnswerRow[])[0];
  }
  return must(await db().from("homework_answers").insert({ question_id: questionId, student_id: studentId, text: clean, checks: 0, updated_at: now }).select("*").single(), "save answer") as HomeworkAnswerRow;
}

/** For a parent: how far along each worksheet is, by classwork item id. */
export async function sheetProgress(classworkIds: string[]): Promise<Map<string, { answered: number; total: number; checks: number }>> {
  const out = new Map<string, { answered: number; total: number; checks: number }>();
  const sheets = await readySheets(classworkIds);
  for (const [classworkId, list] of sheets) {
    const questions = (must(await db().from("homework_questions").select("id, in_doc_only").in("sheet_id", list.map((s) => s.id)), "questions") as Pick<HomeworkQuestionRow, "id" | "in_doc_only">[]).filter((q) => !q.in_doc_only);
    const answers = questions.length ? (must(await db().from("homework_answers").select("question_id, text, checks").in("question_id", questions.map((q) => q.id)), "answers") as Pick<HomeworkAnswerRow, "question_id" | "text" | "checks">[]) : [];
    out.set(classworkId, { answered: answers.filter((a) => a.text.trim()).length, total: questions.length, checks: answers.reduce((n, a) => n + a.checks, 0) });
  }
  return out;
}

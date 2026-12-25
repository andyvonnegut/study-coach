import { addDays } from "@/lib/dates";
import { fileKeyOf } from "@/lib/ingest/classwork";
import { isStale } from "@/lib/ingest/classwork-files";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ClassworkFileRow, ClassworkRow } from "@/lib/types";

/**
 * Which of the student's own attached work to read next. A piece is read when
 * it has a current stored copy that no feedback has been written from: the
 * first time it is seen, and again each time the document changes.
 */

/** Pieces of work read in one run. */
export const ITEMS_PER_RUN = 6;
const FILES_PER_ITEM = 3;
const GIVEN_PER_ITEM = 2;
const MAX_BYTES = 8_000_000;
/** Open work is read from a week before it is due until two weeks after. */
const AHEAD_DAYS = 7;
const BEHIND_DAYS = 14;
/** Work on anything, however old, is read when the document changed this recently. */
const CHANGED_DAYS = 7;
const READABLE = new Set(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"]);

export type EvalPick = { item: ClassworkRow; mine: ClassworkFileRow[]; given: ClassworkFileRow[] };

/** A claim older than this was left by a run that died: the work is free again. */
export const CLAIM_MS = 10 * 60_000;
export const inHand = (f: Pick<ClassworkFileRow, "evaluating_since">, now: Date = new Date()) => Boolean(f.evaluating_since) && now.getTime() - Date.parse(f.evaluating_since!) < CLAIM_MS;

const readable = (f: ClassworkFileRow) => READABLE.has(f.content_type ?? "") && (f.bytes ?? 0) <= MAX_BYTES;
const graded = (status: string | null) => /graded|returned/i.test(status ?? "");
const handedIn = (status: string | null) => /turned in/i.test(status ?? "");

/** Pure, so the choice can be tested without storage. */
export function pickForEvaluation(rows: ClassworkRow[], files: ClassworkFileRow[], today: string, now: Date = new Date()): { send: EvalPick[]; waiting: number } {
  const changedSince = now.getTime() - CHANGED_DAYS * 86_400_000;
  const picks: EvalPick[] = [];
  for (const item of rows) {
    if (item.removed_at || item.kind === "material" || item.kind === "announcement" || graded(item.classroom_status)) continue;
    const own = files.filter((f) => f.classwork_id === item.id && item.submitted.some((s) => fileKeyOf(s.url) === fileKeyOf(f.url)));
    if (!own.length) continue;
    // A copy about to be replaced is not worth reading: wait for the new one.
    if (own.some(isStale)) continue;
    // Another run is reading it right now.
    if (own.some((f) => inHand(f, now))) continue;
    const mine = own.filter(readable);
    if (!mine.some((f) => !f.evaluated_at)) continue;
    const day = item.due_date ?? item.posted_date ?? item.first_seen;
    const inWindow = handedIn(item.classroom_status) ? day >= addDays(today, -BEHIND_DAYS) : day >= addDays(today, -BEHIND_DAYS) && (!item.due_date || item.due_date <= addDays(today, AHEAD_DAYS));
    const changed = own.some((f) => f.latest_modified_at && Date.parse(f.latest_modified_at) >= changedSince);
    if (!inWindow && !changed) continue;
    const given = files.filter((f) => f.classwork_id === item.id && readable(f) && item.materials.some((m) => fileKeyOf(m.url) === fileKeyOf(f.url)));
    picks.push({ item, mine: mine.slice(0, FILES_PER_ITEM), given: given.slice(0, GIVEN_PER_ITEM) });
  }
  // Work still open comes first, soonest due first, so the feedback arrives while it can be used.
  const rank = (p: EvalPick) => (handedIn(p.item.classroom_status) ? 1 : 0);
  picks.sort((a, b) => rank(a) - rank(b) || (a.item.due_date ?? "9999").localeCompare(b.item.due_date ?? "9999") || a.item.title.localeCompare(b.item.title));
  return { send: picks.slice(0, ITEMS_PER_RUN), waiting: Math.max(0, picks.length - ITEMS_PER_RUN) };
}

export async function workToEvaluate(today: string, now: Date = new Date()): Promise<{ send: EvalPick[]; waiting: number; classes: ClassRow[] }> {
  const classes = must(await db().from("classes").select("*").eq("active", true), "classes") as ClassRow[];
  if (!classes.length) return { send: [], waiting: 0, classes };
  const rows = (must(await db().from("classwork").select("*").in("class_id", classes.map((c) => c.id)).is("removed_at", null), "classwork") as ClassworkRow[]).filter((r) => (r.submitted ?? []).length > 0 && !graded(r.classroom_status));
  const files: ClassworkFileRow[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    files.push(...(must(await db().from("classwork_files").select("*").in("classwork_id", rows.slice(i, i + 200).map((r) => r.id)), "classwork files") as ClassworkFileRow[]));
  }
  return { ...pickForEvaluation(rows, files, today, now), classes };
}

/** How many pieces of the student's work are waiting for feedback. */
export async function workAwaitingEvaluation(today: string): Promise<number> {
  const w = await workToEvaluate(today);
  return w.send.length + w.waiting;
}

import { resolveStatus } from "@/lib/aspen/score";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow } from "@/lib/types";
import { dedupeKey, identifiesAssignment, matchExisting } from "./dedupe";
import { sha256 } from "./hash";
import type { IncomingAssignment } from "./types";

const VALID_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Hash of everything about an assignment that matters; unchanged means "seen again, nothing new". */
export function fingerprintOf(a: IncomingAssignment, due: string | null): string {
  return sha256(
    JSON.stringify([
      a.title.trim(),
      due,
      a.status,
      a.extra?.classroom_status ?? null,
      a.description.trim(),
      [...a.materials].sort(),
      a.extra?.grade ?? null,
      a.extra?.points ?? null,
      a.extra?.note ?? null,
    ]),
  );
}

export type UpsertResult = { rows: AssignmentRow[]; created: number; updated: number; unchanged: number };

async function logChange(a: AssignmentRow, day: string, kind: "new" | "status" | "due" | "details", from: string | null, to: string | null) {
  await db().from("homework_changes").insert({ assignment_id: a.id, class_id: a.class_id, day, kind, from_value: from, to_value: to });
}

/**
 * Insert or update normalized assignments for one class.
 *  - An item already on record with the same content only has its "last seen" date moved.
 *  - A changed item updates the existing row and logs what changed.
 *  - Only an item that matches nothing on record becomes a new row.
 * `sameAs` lets a caller (the change judge) say "item i is existing row X".
 */
export async function upsertAssignments(
  classId: string,
  items: IncomingAssignment[],
  /** The raw import these came from; null for items read straight off Classroom. */
  importId: string | null,
  /** `quiet`: a reworded description is recorded without being logged as a change. */
  opts: { classroomIds?: string[]; day?: string; sameAs?: Map<number, string>; quiet?: boolean } = {},
): Promise<UpsertResult> {
  const day = opts.day ?? new Date().toISOString().slice(0, 10);
  const existing = must(await db().from("assignments").select("*").eq("class_id", classId), "assignments") as AssignmentRow[];
  const out: UpsertResult = { rows: [], created: 0, updated: 0, unchanged: 0 };
  for (const [index, item] of items.entries()) {
    const title = item.title.trim().slice(0, 500);
    if (!title) continue;
    const due = item.due_date && VALID_DATE.test(item.due_date) ? item.due_date : null;
    const incoming = { class_id: classId, title, due_date: due, source_url: item.source_url };
    const fingerprint = fingerprintOf(item, due);
    const judged = opts.sameAs?.get(index);
    const post = opts.classroomIds?.[index];
    const known = post && existing.find(e=>e.classwork_id===post);
    // A distinct formal ID always wins over a reused title or shared course URL.
    const candidates = existing.filter(e=>e.schoolwork?.state!=="merged" && (!post || !e.classwork_id));
    const match = known || (judged ? candidates.find(e=>e.id===judged) : null) || matchExisting(candidates, incoming);
    if (match) {
      const prev = match as AssignmentRow;
      // The gradebook first, then what this source says: one rule for every writer.
      const status = resolveStatus(item.status, prev.gradebook?.score);
      // Classroom's own reading is the record: a status that has drifted from it (edited by hand,
      // or left by another source) is put right even when nothing in Classroom changed.
      const said = item.extra?.classroom_status ?? null;
      const drifted = Boolean(post) && status !== "unknown" && (prev.status !== status || (said !== null && (prev.classroom_status ?? null) !== said));
      // A loose mention judged to be an item that Classroom itself describes adds nothing: Classroom's record stands.
      if ((prev.fingerprint === fingerprint && !drifted) || (judged && identifiesAssignment(prev.source_url))) {
        // seen again, nothing new: no rewrite, no change record
        if (!prev.last_seen || prev.last_seen < day) {
          await db().from("assignments").update({ last_seen: day }).eq("id", prev.id);
          prev.last_seen = day;
        }
        out.rows.push(prev);
        out.unchanged++;
        continue;
      }
      const sources = !importId || prev.source_import_ids.includes(importId) ? prev.source_import_ids : [...prev.source_import_ids, importId];
      const patch: Partial<AssignmentRow> = { source_import_ids: sources, updated_at: new Date().toISOString(), fingerprint };
      if (!prev.last_seen || prev.last_seen < day) patch.last_seen = day;
      if (status !== "unknown") patch.status = status;
      if (item.extra) {
        if (item.extra.classroom_status) patch.classroom_status = item.extra.classroom_status;
        if (item.extra.posted_date) patch.posted_date = item.extra.posted_date;
        if (item.extra.points) patch.points = item.extra.points;
        if (item.extra.grade) patch.grade = item.extra.grade;
        if (item.extra.note) patch.note = item.extra.note;
      }
      if (!prev.parent_edited) {
        // newer information wins, but never blank out something we already know
        if (!judged && !prev.schoolwork?.locked && (!post || !prev.schoolwork || due)) patch.title = title; // a judged match keeps the wording already on record
        if (item.description.trim()) patch.description = item.description;
        if (due && !prev.schoolwork?.override) patch.due_date = due;
        if (!prev.schoolwork) patch.type = item.type;
        if (item.materials.length) patch.materials = [...new Set([...prev.materials, ...item.materials])];
        if (item.source_url) patch.source_url = item.source_url;
        if (!post || identifiesAssignment(item.source_url)) patch.dedupe_key = dedupeKey({ class_id: classId, title: patch.title ?? prev.title, due_date: due ?? prev.due_date, source_url: item.source_url ?? prev.source_url });
      }
      const before = { status: prev.status, due_date: prev.due_date, classroom: prev.classroom_status ?? null, hadFingerprint: Boolean(prev.fingerprint) };
      const row = must(await db().from("assignments").update(patch).eq("id", prev.id).select("*").single(), "update assignment") as AssignmentRow;
      Object.assign(prev, row);
      if (row.status !== before.status) await logChange(row, day, "status", before.classroom ?? before.status, row.classroom_status ?? row.status);
      else if (row.due_date !== before.due_date) await logChange(row, day, "due", before.due_date, row.due_date);
      else if (before.hadFingerprint && !opts.quiet) await logChange(row, day, "details", null, null);
      out.rows.push(row);
      out.updated++;
    } else {
      const row = must(
        await db()
          .from("assignments")
          .insert({
            class_id: classId,
            title,
            description: item.description,
            due_date: due,
            type: item.type,
            status: item.status,
            materials: item.materials,
            source_url: item.source_url,
            source_import_ids: importId ? [importId] : [],
            ...(post ? {classwork_id:post} : {}),
            dedupe_key: post && !identifiesAssignment(item.source_url) ? "classwork:"+post : dedupeKey(incoming),
            posted_date: item.extra?.posted_date ?? null,
            classroom_status: item.extra?.classroom_status ?? null,
            points: item.extra?.points ?? null,
            grade: item.extra?.grade ?? null,
            note: item.extra?.note ?? null,
            fingerprint,
            first_seen: day,
            last_seen: day,
          })
          .select("*")
          .single(),
        "insert assignment",
      ) as AssignmentRow;
      await logChange(row, day, "new", null, row.classroom_status ?? row.status);
      existing.push(row);
      out.rows.push(row);
      out.created++;
    }
  }
  return out;
}

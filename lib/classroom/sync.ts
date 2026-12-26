import { isOpen } from "@/lib/homework";
import { upsertAssignments, type UpsertResult } from "@/lib/ingest/assignments";
import type { IncomingAssignment } from "@/lib/ingest/types";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, AssignmentStatus, AssignmentType, ClassworkRow } from "@/lib/types";
import { isHomework } from "./category";
import { itemKey } from "./snapshot";

/** Classroom's wording as the app's four states. */
export function statusFrom(text: string | null): AssignmentStatus {
  const s = (text ?? "").toLowerCase();
  if (s.includes("missing")) return "missing";
  if (s.includes("graded") || s.includes("returned")) return "graded";
  if (s.includes("turned in") || s.includes("submitted") || s.includes("handed in")) return "submitted";
  if (s.includes("assigned")) return "assigned";
  return "unknown";
}

function typeOf(row: ClassworkRow): AssignmentType {
  if (/\b(test|exam|summative|unit assessment)\b/i.test(row.title)) return "test";
  if (row.kind === "quiz" || row.category === "assessment") return "quiz";
  if (/\bproject\b/i.test(row.title)) return "project";
  return "homework";
}

export function homeworkFrom(row: ClassworkRow): IncomingAssignment {
  return {
    class_name: null,
    title: row.title,
    description: [row.topic ? `Topic: ${row.topic}` : "", row.description].filter(Boolean).join("\n"),
    due_date: row.due_date,
    type: typeOf(row),
    status: statusFrom(row.classroom_status),
    materials: row.materials.map((m) => m.title),
    source_url: row.source_url,
    extra: { posted_date: row.posted_date, classroom_status: row.classroom_status, points: row.points, grade: row.grade, note: null },
  };
}

/**
 * Which of a class's Classroom items are on record, by item id. Anything else
 * that mentions one of them (a pasted page, a posted item) adds nothing:
 * the collector's record decides what the item says and whether it is homework.
 */
export async function itemsOnRecord(classId: string): Promise<Set<string>> {
  const rows = must(await db().from("classwork").select("external_id").eq("class_id", classId), "classwork ids") as Pick<ClassworkRow, "external_id">[];
  return new Set(rows.map((r) => r.external_id));
}

/** The Classroom item a link points at, as its number; null for any other link. */
export function linkedItem(url: string | null | undefined): string | null {
  const id = (url ?? "").match(/classroom\.google\.com\/(?:u\/\d+\/)?c\/[^/]+\/[a-z]+\/([^/?#]+)/)?.[1];
  return id ? itemKey(id) : null;
}

export type HomeworkSync = Pick<UpsertResult, "created" | "updated" | "unchanged"> & { withdrawn: number };

/**
 * Bring one class's homework list in line with its classwork. Homework is the
 * classwork that has to be handed in by a date; everything else is the record
 * of what was taught and stays out of the list. Items are matched by their
 * Classroom link, so nothing is added twice and every change is logged.
 */
export async function syncHomework(classId: string, day: string, today: string = day, opts: { quiet?: boolean } = {}): Promise<HomeworkSync> {
  const rows = must(await db().from("classwork").select("*").eq("class_id", classId), "classwork") as ClassworkRow[];
  // A normalized task can own an undated worksheet. Continue syncing its official
  // submission status, even if the teacher never adds a Classroom due date.
  const known = must(await db().from("assignments").select("classwork_id,schoolwork").eq("class_id", classId)) as Pick<AssignmentRow,"classwork_id"|"schoolwork">[];
  const tracked = new Set(known.filter(a=>a.schoolwork).map(a=>a.classwork_id));
  const due = rows.filter(r=>isHomework(r)||(!r.removed_at && tracked.has(r.id)));
  const result = await upsertAssignments(classId, due.map(homeworkFrom), null, { day, quiet: opts.quiet, classroomIds: due.map(r=>r.id) });
  for (const [i, row] of result.rows.entries()) {
    if (due[i] && row.classwork_id !== due[i].id) must(await db().from("assignments").update({ classwork_id: due[i].id }).eq("id", row.id), "link homework");
  }
  // Work the teacher took down is no longer owed.
  let withdrawn = 0;
  const removed = rows.filter((r) => r.removed_at).map((r) => r.id);
  if (removed.length) {
    const linked = must(await db().from("assignments").select("*").in("classwork_id", removed), "linked homework") as AssignmentRow[];
    for (const a of linked.filter((a) => isOpen(a, today))) {
      await db().from("assignments").update({ parent_mark: "not_needed", parent_mark_at: new Date().toISOString() }).eq("id", a.id);
      await db().from("homework_changes").insert({ assignment_id: a.id, class_id: a.class_id, day, kind: "marked", from_value: null, to_value: "removed" });
      withdrawn++;
    }
  }
  return { created: result.created, updated: result.updated, unchanged: result.unchanged, withdrawn };
}

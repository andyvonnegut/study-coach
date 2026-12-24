import { db, must } from "@/lib/supabase/admin";
import type { ExtractedAssignment } from "@/lib/schemas";
import type { AssignmentRow } from "@/lib/types";
import { dedupeKey, matchExisting } from "./dedupe";

const VALID_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Insert or update normalized assignments for one class. Returns the affected rows. */
export async function upsertAssignments(
  classId: string,
  items: ExtractedAssignment[],
  importId: string,
): Promise<{ rows: AssignmentRow[]; created: number; updated: number }> {
  const existing = must(await db().from("assignments").select("*").eq("class_id", classId), "assignments") as AssignmentRow[];
  const rows: AssignmentRow[] = [];
  let created = 0;
  let updated = 0;
  for (const item of items) {
    const title = item.title.trim().slice(0, 500);
    if (!title) continue;
    const due = item.due_date && VALID_DATE.test(item.due_date) ? item.due_date : null;
    const incoming = { class_id: classId, title, due_date: due, source_url: item.source_url };
    const match = matchExisting(existing, incoming);
    if (match) {
      const prev = match as AssignmentRow;
      const sources = prev.source_import_ids.includes(importId) ? prev.source_import_ids : [...prev.source_import_ids, importId];
      const patch: Partial<AssignmentRow> = { source_import_ids: sources, updated_at: new Date().toISOString() };
      if (item.status !== "unknown") patch.status = item.status;
      if (!prev.parent_edited) {
        // newer information wins, but never blank out something we already know
        patch.title = title;
        if (item.description.trim()) patch.description = item.description;
        if (due) patch.due_date = due;
        patch.type = item.type;
        if (item.materials.length) patch.materials = [...new Set([...prev.materials, ...item.materials])];
        if (item.source_url) patch.source_url = item.source_url;
        patch.dedupe_key = dedupeKey({ class_id: classId, title, due_date: due ?? prev.due_date, source_url: item.source_url ?? prev.source_url });
      }
      const row = must(await db().from("assignments").update(patch).eq("id", prev.id).select("*").single(), "update assignment") as AssignmentRow;
      Object.assign(prev, row);
      rows.push(row);
      updated++;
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
            source_import_ids: [importId],
            dedupe_key: dedupeKey(incoming),
          })
          .select("*")
          .single(),
        "insert assignment",
      ) as AssignmentRow;
      existing.push(row);
      rows.push(row);
      created++;
    }
  }
  return { rows, created, updated };
}

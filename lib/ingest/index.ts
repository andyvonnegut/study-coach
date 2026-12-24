import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ImportRow } from "@/lib/types";
import { sha256 } from "./hash";
import type { NewImport } from "./types";

export async function listClasses(): Promise<ClassRow[]> {
  return must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
}

/** Find a class by name (case-insensitive) or create it. */
export async function ensureClass(
  name: string,
  defaults: { teacher?: string | null; subject?: string | null; active?: boolean } = {},
): Promise<ClassRow> {
  const clean = name.trim().replace(/\s+/g, " ");
  const classes = await listClasses();
  const found = classes.find((c) => c.name.toLowerCase() === clean.toLowerCase());
  if (found) {
    if (!found.teacher && defaults.teacher) {
      await db().from("classes").update({ teacher: defaults.teacher }).eq("id", found.id);
      found.teacher = defaults.teacher;
    }
    return found;
  }
  return must(
    await db()
      .from("classes")
      .insert({ name: clean, teacher: defaults.teacher ?? null, subject: defaults.subject ?? null, active: defaults.active ?? true })
      .select("*")
      .single(),
    "create class",
  ) as ClassRow;
}

/**
 * The single way anything enters the system. Stores the raw drop exactly as
 * received. Returns the existing row when the same content was already stored.
 */
export async function createImport(item: NewImport): Promise<{ row: ImportRow; duplicate: boolean }> {
  let classId = item.classId ?? null;
  if (!classId && item.className) classId = (await ensureClass(item.className)).id;
  const hashInput =
    item.hashOf ??
    [item.source, classId ?? "", item.rawText ?? "", item.rawJson ? JSON.stringify(item.rawJson) : "", ...(item.filePaths ?? [])].join("|");
  const content_hash = sha256(hashInput);
  const existing = await db().from("imports").select("*").eq("content_hash", content_hash).maybeSingle();
  if (existing.data) return { row: existing.data as ImportRow, duplicate: true };
  const inserted = await db()
    .from("imports")
    .insert({
      class_id: classId,
      source: item.source,
      raw_text: item.rawText ?? null,
      raw_json: item.rawJson ?? null,
      file_paths: item.filePaths ?? [],
      content_hash,
      import_date: item.importDate ?? new Date().toISOString().slice(0, 10),
      status: "pending",
    })
    .select("*")
    .single();
  if (inserted.error) {
    // lost a race with another writer on the unique hash
    const again = await db().from("imports").select("*").eq("content_hash", content_hash).maybeSingle();
    if (again.data) return { row: again.data as ImportRow, duplicate: true };
    throw new Error(`import: ${inserted.error.message}`);
  }
  return { row: inserted.data as ImportRow, duplicate: false };
}

import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, ImportRow } from "@/lib/types";
import { sha256 } from "./hash";
import type { NewImport } from "./types";

export async function listClasses(): Promise<ClassRow[]> {
  return must(await db().from("classes").select("*").order("name"), "classes") as ClassRow[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type ClassDefaults = {
  teacher?: string | null;
  subject?: string | null;
  active?: boolean;
  /** Google Classroom course id, when the source knows it. */
  externalId?: string | null;
  /** Let a small model decide whether an unknown name is a known class under a new name. */
  askModel?: boolean;
};

async function askModelForClass(name: string, teacher: string | null, candidates: ClassRow[]): Promise<ClassRow | null> {
  if (!candidates.length) return null;
  try {
    const { callStructured } = await import("@/lib/llm");
    const { classMatchPrompt } = await import("@/lib/prompts");
    const { ClassMatchSchema } = await import("@/lib/schemas");
    const out = await callStructured({
      purpose: "class-match",
      tier: "light",
      promptVersion: classMatchPrompt.version,
      system: [{ type: "text", text: classMatchPrompt.system }],
      content: classMatchPrompt.build({ name, teacher, known: candidates.map((c) => ({ name: c.name, teacher: c.teacher, aliases: c.aliases ?? [] })) }),
      schema: ClassMatchSchema,
      effort: "low",
      maxTokens: 2000,
      timeoutMs: 45_000,
    });
    return out.match ? candidates[out.match - 1] ?? null : null;
  } catch {
    return null; // a new class a parent can merge is safer than a blocked import
  }
}

/**
 * Find the class this name belongs to, or create it. Identity, in order: the
 * Classroom course id, then the name or a name it has been seen under, then
 * (if asked) a model's judgement. The first name stays the display name.
 */
export async function ensureClass(name: string, defaults: ClassDefaults = {}): Promise<ClassRow> {
  const clean = name.trim().replace(/\s+/g, " ");
  const classes = await listClasses();
  const ext = defaults.externalId ?? null;
  // a class already tied to a different course is a different class, whatever it is called
  const compatible = (c: ClassRow) => !ext || !c.external_id || c.external_id === ext;
  let found = ext ? classes.find((c) => c.external_id === ext) : undefined;
  found ??= classes.find((c) => compatible(c) && (same(c.name, clean) || (c.aliases ?? []).some((a) => same(a, clean))));
  if (!found && defaults.askModel) found = (await askModelForClass(clean, defaults.teacher ?? null, classes.filter(compatible))) ?? undefined;
  if (found) {
    const patch: Partial<ClassRow> = {};
    if (!found.teacher && defaults.teacher) patch.teacher = defaults.teacher;
    if (!found.external_id && ext) patch.external_id = ext;
    if (!same(found.name, clean) && !(found.aliases ?? []).some((a) => same(a, clean))) patch.aliases = [...(found.aliases ?? []), clean];
    if (Object.keys(patch).length) {
      await db().from("classes").update(patch).eq("id", found.id);
      Object.assign(found, patch);
    }
    return found;
  }
  const taken = classes.some((c) => same(c.name, clean)); // same name, different course
  return must(
    await db()
      .from("classes")
      .insert({ name: taken ? `${clean} (${ext})` : clean, teacher: defaults.teacher ?? null, subject: defaults.subject ?? null, active: defaults.active ?? true, external_id: ext, aliases: [] })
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

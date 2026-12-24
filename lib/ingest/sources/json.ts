import { z } from "zod";
import type { ExtractedAssignment } from "@/lib/schemas";
import type { ImportSource } from "../types";

/** Shape accepted by POST /api/ingest for structured items. */
export const IngestItem = z.object({
  class: z.string().min(1).max(200).optional(),
  title: z.string().min(1).max(500),
  due: z.string().max(40).optional().nullable(),
  description: z.string().max(20000).optional(),
  type: z.string().max(40).optional(),
  status: z.string().max(40).optional(),
  materials: z.array(z.string().max(2000)).max(50).optional(),
  url: z.string().max(2000).optional(),
});
export type IngestItem = z.infer<typeof IngestItem>;

export function toDate(input: string | null | undefined): string | null {
  if (!input) return null;
  const iso = input.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (iso) return iso;
  const us = input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  return null;
}

const TYPES = ["homework", "quiz", "test", "project", "reading"] as const;
const STATUSES = ["assigned", "missing", "submitted", "graded", "unknown"] as const;

export function itemToAssignment(item: IngestItem): ExtractedAssignment {
  const type = TYPES.find((t) => item.type?.toLowerCase().includes(t)) ?? "homework";
  const status = STATUSES.find((s) => item.status?.toLowerCase().includes(s)) ?? "assigned";
  return {
    class_name: item.class ?? null,
    title: item.title,
    description: item.description ?? "",
    due_date: toDate(item.due),
    type,
    status,
    materials: item.materials ?? [],
    source_url: item.url ?? null,
  };
}

export const jsonSource: ImportSource = {
  id: "json",
  structured(imp) {
    const parsed = z.array(IngestItem).safeParse(Array.isArray(imp.raw_json) ? imp.raw_json : [imp.raw_json]);
    if (!parsed.success) return null;
    const items = parsed.data.map(itemToAssignment);
    // Without a class on every item (and none on the import) the model has to classify.
    return items.every((i) => i.class_name) || imp.class_id ? items : null;
  },
  modelText(imp) {
    return imp.raw_text ?? JSON.stringify(imp.raw_json, null, 2);
  },
};

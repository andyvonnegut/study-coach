import { z } from "zod";
import type { ImportRow } from "@/lib/types";
import { createImport } from "./index";
import { IngestItem } from "./sources/json";

export const MAX_INTAKE_CHARS = 1_000_000;

const Shape = z.union([
  z.array(IngestItem).min(1).max(200),
  IngestItem,
  z.object({ text: z.string().min(1).max(MAX_INTAKE_CHARS), class: z.string().max(200).optional() }),
]);

export class IntakeError extends Error {}

export type IntakeResult = { row: ImportRow; duplicate: boolean };

/**
 * Shared by the API door and the parent's Add page. Takes whatever was
 * dropped in (assignment JSON, an array of them, {"text": ...} or free text)
 * and stores raw imports. Nothing is interpreted here beyond the shape.
 */
export async function intake(raw: string, opts: { classId?: string | null; filePaths?: string[]; forceJson?: boolean } = {}): Promise<IntakeResult[]> {
  const text = raw.trim();
  const files = opts.filePaths ?? [];
  if (!text && !files.length) throw new IntakeError("Nothing to import.");
  if (text.length > MAX_INTAKE_CHARS) throw new IntakeError("That is too much text for one import.");

  let json: unknown = null;
  if (opts.forceJson || /^[[{]/.test(text)) {
    try {
      json = JSON.parse(text);
    } catch {
      if (opts.forceJson) throw new IntakeError("Body is not valid JSON.");
    }
  }
  if (json !== null && typeof json === "object" && !files.length) {
    const parsed = Shape.safeParse(json);
    if (parsed.success) {
      const body = parsed.data;
      if (!Array.isArray(body) && "text" in body) {
        return [await createImport({ source: "paste", rawText: body.text, className: body.class ?? null, classId: opts.classId })];
      }
      const out: IntakeResult[] = [];
      // one import per item, so each assignment keeps its own raw record
      for (const item of Array.isArray(body) ? body : [body]) {
        out.push(await createImport({ source: "json", rawJson: item, className: item.class ?? null, classId: item.class ? null : opts.classId }));
      }
      return out;
    }
    if (opts.forceJson) throw new IntakeError(`Unrecognized JSON shape: ${z.prettifyError(parsed.error).slice(0, 300)}`);
    // JSON we don't recognize is still information: let the extraction model read it as text.
  }
  return [await createImport({ source: files.length ? "screenshot" : "paste", rawText: text || null, classId: opts.classId, filePaths: files })];
}

import { randomUUID } from "node:crypto";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { localDate } from "@/lib/dates";
import { intake, IntakeError } from "@/lib/ingest/intake";
import { classifyLlmError, friendlyLlmMessage } from "@/lib/llm-errors";
import { processImport } from "@/lib/pipeline/steps/extract";
import { BUCKET, db } from "@/lib/supabase/admin";

export const maxDuration = 120;

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
const MAX_TOTAL = 4 * 1024 * 1024; // Vercel caps request bodies at 4.5 MB

/** The parent's Add page: store the raw drop, then extract right away so the preview is live. */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("parent");
    const form = await request.formData();
    const text = String(form.get("text") ?? "");
    const classId = String(form.get("class_id") ?? "") || null;
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) throw new HttpError(413, "Those files are too large together (4 MB limit). Add them in smaller batches.");
    const paths: string[] = [];
    for (const f of files) {
      const ext = TYPES[f.type];
      if (!ext) throw new HttpError(400, `${f.name}: only images and PDFs can be imported.`);
      const path = `imports/${localDate(profile.timezone)}/${randomUUID()}.${ext}`;
      const { error } = await db().storage.from(BUCKET).upload(path, Buffer.from(await f.arrayBuffer()), { contentType: f.type });
      if (error) throw new Error(`upload: ${error.message}`);
      paths.push(path);
    }
    const results = await intake(text, { classId, filePaths: paths }).catch((e) => {
      if (e instanceof IntakeError) throw new HttpError(400, e.message);
      throw e;
    });

    const today = localDate(profile.timezone);
    const ids: string[] = [];
    let problem: string | null = null;
    for (const r of results) {
      ids.push(r.row.id);
      if (r.row.status !== "pending") continue; // seen before and already handled
      try {
        const out = await processImport(r.row, today);
        if (out.status === "failed") problem = out.error ?? "Extraction failed.";
      } catch (e) {
        // The raw import is safe; the daily run will pick it up again.
        const err = classifyLlmError(e);
        problem = friendlyLlmMessage(err.code, "parent");
      }
    }
    return Response.json({ ids, duplicates: results.filter((r) => r.duplicate).length, problem });
  } catch (e) {
    return errorResponse(e);
  }
}

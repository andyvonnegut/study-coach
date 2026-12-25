import { sha256 } from "@/lib/ingest/hash";
import { contentTypeOf, missingFiles, type WantedFile } from "@/lib/ingest/classwork-files";
import { BUCKET, db, must } from "@/lib/supabase/admin";
import type { ClassworkFileRow } from "@/lib/types";

/**
 * Copies of attachments, sent by a collector. A function body is too small for
 * a scanned worksheet, so the collector is handed a one-time upload address per
 * file, puts the bytes straight into the private bucket, and then says it did.
 */

/** How many uploads one run is offered: enough to catch up in a day, small enough for a script with a time limit. */
export const FILES_PER_RUN = 25;

/** Where a given attachment's copy lives. Derived, so a confirmation cannot name some other object. */
export const copyPath = (w: Pick<WantedFile, "class_id" | "classwork_id" | "url">) => `classwork/${w.class_id}/${w.classwork_id}/${sha256(w.url).slice(0, 20)}`;

export type UploadOffer = WantedFile & { path: string; upload_url: string };

export async function offerUploads(limit = FILES_PER_RUN): Promise<{ offers: UploadOffer[]; waiting: number }> {
  const wanted = await missingFiles();
  const offers: UploadOffer[] = [];
  for (const w of wanted.slice(0, limit)) {
    const path = copyPath(w);
    const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path, { upsert: true });
    if (error || !data) throw new Error(`upload address: ${error?.message ?? "none returned"}`);
    offers.push({ ...w, path, upload_url: data.signedUrl });
  }
  return { offers, waiting: wanted.length };
}

export type Uploaded = { classwork_id: string; url: string; name: string; content_type?: string | null; bytes?: number | null; /** the document's "last changed" time when it was copied */ modified_at?: string | null };

/** Record uploads the collector says it made, after checking each object is really there. */
export async function confirmUploads(done: Uploaded[]): Promise<{ stored: number; rejected: string[] }> {
  const wanted = await missingFiles();
  const rejected: string[] = [];
  let stored = 0;
  for (const d of done) {
    const w = wanted.find((x) => x.classwork_id === d.classwork_id && x.url === d.url);
    if (!w) {
      rejected.push(`${d.name}: not an attachment waiting for a copy`);
      continue;
    }
    const path = copyPath(w);
    const folder = path.slice(0, path.lastIndexOf("/"));
    const file = path.slice(path.lastIndexOf("/") + 1);
    const { data: listed } = await db().storage.from(BUCKET).list(folder, { search: file });
    const object = (listed ?? []).find((o) => o.name === file);
    if (!object) {
      rejected.push(`${d.name}: nothing was uploaded`);
      continue;
    }
    const size = Number((object.metadata as { size?: number } | null)?.size ?? d.bytes ?? 0);
    const type = (object.metadata as { mimetype?: string } | null)?.mimetype;
    const content_type = d.content_type || (type && type !== "application/octet-stream" ? type : contentTypeOf(d.name));
    const modified = d.modified_at && !Number.isNaN(Date.parse(d.modified_at)) ? new Date(d.modified_at).toISOString() : null;
    const had = must(await db().from("classwork_files").select("id, storage_path").eq("classwork_id", w.classwork_id).eq("url", w.url), "classwork file") as Pick<ClassworkFileRow, "id" | "storage_path">[];
    if (had[0]) {
      // A newer copy of a document the student is still working on: the feedback written from the old copy no longer stands.
      const now = new Date().toISOString();
      must(await db().from("classwork_files").update({ title: w.title, storage_path: path, content_type, bytes: size || null, fetched_at: now, source_modified_at: modified ?? now, evaluated_at: null }).eq("id", had[0].id).select("id"), "refresh classwork file");
      if (had[0].storage_path !== path) await db().storage.from(BUCKET).remove([had[0].storage_path]);
    } else {
      must(await db().from("classwork_files").insert({ classwork_id: w.classwork_id, url: w.url, title: w.title, storage_path: path, content_type, bytes: size || null, source_modified_at: modified }).select("id"), "record classwork file") as Pick<ClassworkFileRow, "id">[];
    }
    stored++;
  }
  return { stored, rejected };
}

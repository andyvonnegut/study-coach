import { BUCKET, db, must } from "@/lib/supabase/admin";
import type { ClassworkFile, ClassworkFileRow, ClassworkRow } from "@/lib/types";
import { sha256 } from "./hash";

/**
 * Copies of classwork attachments. The files are downloaded in the browser
 * (they need the school login), then matched to their classwork item by name
 * and put in the private uploads bucket.
 */

export type WantedFile = { classwork_id: string; class_id: string; url: string; title: string; kind: string | null; fetch_url: string };

/** Where a Drive file or a Google Doc can be downloaded from; null for things that are not files (forms, folders, web links). */
export function downloadUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const id = u.pathname.match(/\/d\/([^/]+)/)?.[1];
    if (!id) return null;
    if (u.host === "drive.google.com" && u.pathname.startsWith("/file/d/")) return `https://drive.google.com/uc?export=download&id=${id}`;
    if (u.host !== "docs.google.com") return null;
    if (u.pathname.startsWith("/document/d/")) return `https://docs.google.com/document/d/${id}/export?format=pdf`;
    if (u.pathname.startsWith("/presentation/d/")) return `https://docs.google.com/presentation/d/${id}/export/pdf`;
    if (u.pathname.startsWith("/spreadsheets/d/")) return `https://docs.google.com/spreadsheets/d/${id}/export?format=pdf`;
    return null;
  } catch {
    return null;
  }
}

/** Every attachment worth keeping a copy of: files and Google documents, not videos. */
export function wantedFrom(rows: Pick<ClassworkRow, "id" | "class_id" | "materials" | "submitted">[]): WantedFile[] {
  const out: WantedFile[] = [];
  for (const row of rows) {
    for (const f of [...row.materials, ...row.submitted] as ClassworkFile[]) {
      const fetch_url = /video/i.test(f.kind ?? "") ? null : downloadUrl(f.url);
      if (fetch_url && !out.some((o) => o.classwork_id === row.id && o.url === f.url)) out.push({ classwork_id: row.id, class_id: row.class_id, url: f.url, title: f.title, kind: f.kind, fetch_url });
    }
  }
  return out;
}

const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
const dropExtension = (s: string) => s.replace(/\.[A-Za-z0-9]{2,5}$/, "");
/** The browser adds " (1)" to a name it already has in the folder. */
const dropCopyNumber = (s: string) => s.replace(/ \(\d+\)$/, "");

/** A downloaded file's name, reduced to what it shares with the attachment's title. */
export const fileKey = (name: string) => squash(dropCopyNumber(dropExtension(name)));
/** A Drive file keeps its name; a Google Doc is exported as "<title>.pdf". */
const titleKeys = (title: string) => [...new Set([squash(dropCopyNumber(title.trim())), squash(dropCopyNumber(dropExtension(title.trim())))])];

export type FileMatch = { name: string; wanted: WantedFile };

/**
 * Pair downloaded files with attachments by name. A file is matched only when
 * exactly one attachment still waiting for a copy has that name.
 */
export function matchFiles(wanted: WantedFile[], names: string[]): { matches: FileMatch[]; unmatched: string[]; unclear: string[] } {
  const out = { matches: [] as FileMatch[], unmatched: [] as string[], unclear: [] as string[] };
  const taken = new Set<WantedFile>();
  for (const name of names) {
    const key = fileKey(name);
    const hits = wanted.filter((w) => !taken.has(w) && titleKeys(w.title).includes(key));
    // the same file attached to several items is one download: any of them will do, the rest match its other copies
    const sameFile = hits.length > 1 && hits.every((h) => h.fetch_url === hits[0].fetch_url);
    if (hits.length === 1 || sameFile) {
      taken.add(hits[0]);
      out.matches.push({ name, wanted: hits[0] });
    } else (hits.length ? out.unclear : out.unmatched).push(name);
  }
  return out;
}

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
};
export const contentTypeOf = (name: string) => TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

/** Attachments that have no stored copy yet. */
export async function missingFiles(): Promise<WantedFile[]> {
  const rows = must(await db().from("classwork").select("id, class_id, materials, submitted"), "classwork") as Pick<ClassworkRow, "id" | "class_id" | "materials" | "submitted">[];
  const have = must(await db().from("classwork_files").select("classwork_id, url"), "classwork files") as Pick<ClassworkFileRow, "classwork_id" | "url">[];
  return wantedFrom(rows).filter((w) => !have.some((h) => h.classwork_id === w.classwork_id && h.url === w.url));
}

/** Put one downloaded file in the private bucket and record it against its classwork item. */
export async function storeFile(wanted: WantedFile, name: string, bytes: Buffer): Promise<ClassworkFileRow> {
  const extension = name.includes(".") ? `.${name.split(".").pop()!.toLowerCase()}` : "";
  const storage_path = `classwork/${wanted.class_id}/${wanted.classwork_id}/${sha256(bytes).slice(0, 16)}${extension}`;
  const content_type = contentTypeOf(name);
  const { error } = await db().storage.from(BUCKET).upload(storage_path, bytes, { contentType: content_type, upsert: true });
  if (error) throw new Error(`upload ${name}: ${error.message}`);
  return must(
    await db().from("classwork_files").insert({ classwork_id: wanted.classwork_id, url: wanted.url, title: wanted.title, storage_path, content_type, bytes: bytes.length }).select("*").single(),
    "record classwork file",
  ) as ClassworkFileRow;
}

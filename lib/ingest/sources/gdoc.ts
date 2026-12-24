import { importPKCS8, SignJWT } from "jose";
import { env } from "@/lib/env";
import type { ExtractedAssignment } from "@/lib/schemas";
import type { ImportRow } from "@/lib/types";
import type { ImportSource, NewImport } from "../types";
import { ensureClass } from "../index";

/**
 * The "Classroom Daily Archive" Google Doc: a running record with one section
 * per day, made of blocks like
 *
 *   === DAY 2027-01-06 ===
 *   [ASSIGNMENT]
 *   class: Algebra 1
 *   title: ...
 *   due: 2027-01-08
 *   instructions:
 *   free text...
 *   [END]
 *   === END DAY ===
 *
 * Each (day, class) becomes one raw import.
 */

export type ArchiveBlock = { type: string; fields: Record<string, string>; body: string; raw: string };
export type ArchiveDay = { date: string; blocks: ArchiveBlock[] };

const BODY_KEYS = new Set(["content", "text", "instructions", "notes"]);

export function parseArchive(text: string): ArchiveDay[] {
  const days: ArchiveDay[] = [];
  let day: ArchiveDay | null = null;
  let block: { type: string; lines: string[] } | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").replace(/\u000b/g, "\n").split("\n")) {
    const dayStart = line.match(/^=== DAY (\d{4}-\d{2}-\d{2}) ===\s*$/);
    if (dayStart) {
      day = { date: dayStart[1], blocks: [] };
      days.push(day);
      block = null;
      continue;
    }
    if (/^=== END DAY ===\s*$/.test(line)) {
      day = null;
      block = null;
      continue;
    }
    if (!day) continue;
    if (block) {
      if (/^\[END\]\s*$/.test(line)) {
        day.blocks.push(finishBlock(block.type, block.lines));
        block = null;
      } else block.lines.push(line);
      continue;
    }
    const start = line.match(/^\[([A-Z_]+)\]\s*$/);
    if (start && start[1] !== "END") block = { type: start[1], lines: [] };
  }
  return days;
}

function finishBlock(type: string, lines: string[]): ArchiveBlock {
  const fields: Record<string, string> = {};
  let body = "";
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([a-z_]+):\s?(.*)$/);
    if (!m) continue;
    if (BODY_KEYS.has(m[1])) {
      body = [m[2], ...lines.slice(i + 1)].join("\n").trim();
      break;
    }
    fields[m[1]] = m[2].trim();
  }
  return { type, fields, body, raw: `[${type}]\n${lines.join("\n")}\n[END]` };
}

const NOT_CAPTURED = /^(not yet (retrieved|captured|transcribed)|exact posted instructions have not yet been transcribed)/i;

function mapType(raw: string): ExtractedAssignment["type"] {
  const t = raw.toLowerCase();
  if (t.includes("test") || t.includes("exam")) return "test";
  if (t.includes("quiz")) return "quiz";
  if (t.includes("project")) return "project";
  if (t.includes("reading")) return "reading";
  return "homework";
}

function mapStatus(raw: string): ExtractedAssignment["status"] {
  const s = raw.toLowerCase();
  if (s.includes("missing")) return "missing";
  if (s.includes("graded") || s.includes("returned")) return "graded";
  if (s.includes("turned in") || s.includes("submitted") || s.includes("done")) return "submitted";
  if (s.includes("assigned")) return "assigned";
  return "unknown";
}

export function assignmentFromBlock(b: ArchiveBlock): ExtractedAssignment | null {
  if (b.type !== "ASSIGNMENT" || !b.fields.title) return null;
  const due = b.fields.due?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  const parts = [b.fields.topic ? `Topic: ${b.fields.topic}` : "", NOT_CAPTURED.test(b.body) ? "" : b.body];
  const materials = b.fields.materials && !/^not yet/i.test(b.fields.materials) ? [b.fields.materials] : [];
  return {
    class_name: b.fields.class || null,
    title: b.fields.title,
    description: parts.filter(Boolean).join("\n"),
    due_date: due,
    type: mapType(b.fields.type ?? ""),
    status: mapStatus(b.fields.status ?? ""),
    materials,
    source_url: b.fields.source || null,
  };
}

/** Group a day's blocks by class. Blocks without a class (the daily [CHECK]) are dropped. */
export function importsFromArchive(text: string): (NewImport & { className: string; meta: { teacher: string | null; topic: string | null; hasWork: boolean } })[] {
  const out: ReturnType<typeof importsFromArchive> = [];
  for (const day of parseArchive(text)) {
    const byClass = new Map<string, ArchiveBlock[]>();
    for (const b of day.blocks) {
      const cls = b.fields.class?.trim();
      if (!cls) continue;
      byClass.set(cls, [...(byClass.get(cls) ?? []), b]);
    }
    for (const [className, blocks] of byClass) {
      const course = blocks.find((b) => b.type === "COURSE");
      const rawText = blocks.map((b) => b.raw).join("\n\n");
      // The same block repeated on a later day is not new information.
      const stable = rawText.replace(/^checked:.*$/gm, "");
      out.push({
        source: "gdoc",
        className,
        rawText,
        rawJson: { day: day.date, blocks: blocks.map(({ type, fields, body }) => ({ type, fields, body })) },
        importDate: day.date,
        hashOf: `gdoc|${className}|${stable}`,
        meta: {
          teacher: course?.fields.teacher || null,
          topic: course?.fields.topic || null,
          hasWork: blocks.some((b) => b.type === "ASSIGNMENT" || b.type === "SYLLABUS"),
        },
      });
    }
  }
  return out;
}

async function googleAccessToken(): Promise<string> {
  const raw = env.googleServiceAccount();
  if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  const json = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  const key = await importPKCS8(json.private_key, "RS256");
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/drive.readonly" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(json.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
  return (await res.json()).access_token as string;
}

export function docIdFrom(input: string): string {
  return input.match(/\/d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? input.trim();
}

export async function fetchDocText(docIdOrUrl: string): Promise<string> {
  const token = await googleAccessToken();
  const id = docIdFrom(docIdOrUrl);
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}/export?mimeType=text/plain`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (res.status === 404 || res.status === 403)
    throw new Error("Google Doc not reachable: share it (Viewer) with the service account's email address.");
  if (!res.ok) throw new Error(`Google Doc export failed (${res.status})`);
  return res.text();
}

export const gdocSource: ImportSource = {
  id: "gdoc",
  async pull(settings) {
    if (!settings.gdoc_id) return null;
    const items = importsFromArchive(await fetchDocText(settings.gdoc_id));
    const out: NewImport[] = [];
    for (const { meta, ...item } of items) {
      // Classes with no teacher, topic or work (clubs, homeroom) start inactive.
      const cls = await ensureClass(item.className, {
        teacher: meta.teacher,
        active: Boolean(meta.teacher || meta.topic || meta.hasWork),
      });
      out.push({ ...item, classId: cls.id });
    }
    return out;
  },
  structured() {
    return null; // ASSIGNMENT blocks are mapped in modelText's counterpart below; other blocks need the model
  },
  modelText(imp: ImportRow) {
    const blocks = ((imp.raw_json as { blocks?: ArchiveBlock[] })?.blocks ?? []).filter((b) => b.type !== "ASSIGNMENT");
    const useful = blocks.filter((b) => !(NOT_CAPTURED.test(b.body) && b.type !== "COURSE"));
    return useful
      .map((b) => `[${b.type}]\n${Object.entries(b.fields).map(([k, v]) => `${k}: ${v}`).join("\n")}\n${b.body}`)
      .join("\n\n");
  },
};

/** ASSIGNMENT blocks are already structured: no model needed for them. */
export function gdocAssignments(imp: ImportRow): ExtractedAssignment[] {
  const blocks = (imp.raw_json as { blocks?: ArchiveBlock[] })?.blocks ?? [];
  return blocks.map((b) => assignmentFromBlock({ ...b, raw: "" })).filter((a): a is ExtractedAssignment => a !== null);
}

import { importPKCS8, SignJWT } from "jose";
import { env } from "@/lib/env";
import type { ExtractedAssignment } from "@/lib/schemas";
import type { ImportRow } from "@/lib/types";
import type { ImportSource, IncomingAssignment, NewImport } from "../types";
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
/** Fields that can follow the free-text body in an ASSIGNMENT block; each may run over several lines. */
const AFTER_BODY = /^(work_review|teacher_feedback):\s?(.*)$/;
/** Lines that change every time the record is looked at, without the work itself changing. */
const VOLATILE = /^(checked|checked_at|detail_reviewed_at):.*$/gm;
export const stableText = (text: string) => text.replace(VOLATILE, "");

/** The Google Classroom course id in a stream, classwork or assignment link. */
export function courseIdFrom(text: string): string | null {
  return text.match(/classroom\.google\.com\/(?:u\/\d+\/)?(?:c|w)\/([A-Za-z0-9_-]{6,})/)?.[1] ?? null;
}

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
      const rest = [m[2], ...lines.slice(i + 1)];
      const bodyLines: string[] = [];
      let tail: string | null = null;
      for (const line of rest) {
        const after = line.match(AFTER_BODY);
        if (after) {
          tail = after[1];
          fields[tail] = after[2].trim();
        } else if (tail) fields[tail] = `${fields[tail]}\n${line}`.trim();
        else bodyLines.push(line);
      }
      body = bodyLines.join("\n").trim();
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
  if (s.includes("turned in") || s.includes("submitted") || s.includes("done") || s.includes("handed in")) return "submitted";
  if (s.includes("assigned")) return "assigned";
  return "unknown";
}

const blank = (v: string | undefined) => (!v || /^(not shown|not yet|none|n\/a|-)?$/i.test(v.trim()) ? null : v.trim());

export function assignmentFromBlock(b: ArchiveBlock): IncomingAssignment | null {
  if (b.type !== "ASSIGNMENT" || !b.fields.title) return null;
  const due = b.fields.due?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  const parts = [b.fields.topic ? `Topic: ${b.fields.topic}` : "", NOT_CAPTURED.test(b.body) ? "" : b.body];
  const materials = b.fields.materials && !/^not yet/i.test(b.fields.materials) ? [b.fields.materials] : [];
  return {
    class_name: b.fields.class || null,
    title: b.fields.title,
    description: parts.filter(Boolean).join("\n"),
    due_date: due,
    // no explicit type: a title that names a quiz or test is one
    type: mapType(b.fields.type || (/\b(quiz|test|exam)\b/i.test(b.fields.title) ? b.fields.title : "")),
    status: mapStatus(b.fields.status ?? ""),
    materials,
    source_url: b.fields.source || null,
    extra: {
      posted_date: b.fields.posted?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
      classroom_status: blank(b.fields.status),
      points: blank(b.fields.points),
      grade: blank(b.fields.grade),
      note: blank(b.fields.reminder_needed)?.slice(0, 500) ?? null,
    },
  };
}

/** Group a day's blocks by class. Blocks without a class (the daily [CHECK]) are dropped. */
export function importsFromArchive(text: string): (NewImport & { className: string; meta: { teacher: string | null; topic: string | null; hasWork: boolean; courseId: string | null } })[] {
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
      const stable = stableText(rawText);
      out.push({
        source: "gdoc",
        className,
        rawText,
        rawJson: { day: day.date, blocks: blocks.map(({ type, fields, body }) => ({ type, fields, body })) },
        importDate: day.date,
        hashOf: `gdoc|${className}|${stable}`,
        meta: {
          teacher: course?.fields.teacher || blocks.find((b) => b.fields.teacher)?.fields.teacher || null,
          topic: course?.fields.topic || null,
          hasWork: blocks.some((b) => b.type === "ASSIGNMENT" || b.type === "SYLLABUS"),
          courseId: blocks.map((b) => courseIdFrom(`${b.fields.stream ?? ""} ${b.fields.classwork ?? ""} ${b.fields.source ?? ""}`)).find(Boolean) ?? null,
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
        externalId: meta.courseId,
        askModel: true,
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
      .map((b) => `[${b.type}]\n${Object.entries(b.fields).filter(([k]) => !["class", "checked", "checked_at", "detail_reviewed_at"].includes(k)).map(([k, v]) => `${k}: ${v}`).join("\n")}\n${b.body}`)
      .join("\n\n");
  },
};

/** ASSIGNMENT blocks are already structured: no model needed for them. */
export function gdocAssignments(imp: ImportRow): IncomingAssignment[] {
  const blocks = (imp.raw_json as { blocks?: ArchiveBlock[] })?.blocks ?? [];
  return blocks.map((b) => assignmentFromBlock({ ...b, raw: "" })).filter((a): a is IncomingAssignment => a !== null);
}

import { z } from "zod";
import { addDays, weekday } from "@/lib/dates";
import { DATA_ONLY_RULE } from "@/lib/prompts/shared";
import { AssignmentTypeEnum } from "@/lib/schemas";
import type { ClassworkRow } from "@/lib/types";

export const version = "schoolwork-v1";
export const kinds = ["assignment", "assessment", "lesson", "material", "optional", "reminder", "update", "information"] as const;
export const finding = z.object({
  kind: z.enum(kinds),
  title: z.string(),
  description: z.string(),
  type: AssignmentTypeEnum,
  mode: z.enum(["paper", "online", "in_class", "unknown"]),
  intent: z.enum(["set", "mention", "reschedule", "cancel", "reinstate"]),
  date: z.string().nullable(),
  date_phrase: z.string().nullable(),
  time: z.string().nullable(),
  requirements: z.array(z.string()),
  topics: z.array(z.string()),
  related: z.array(z.string()),
  evidence: z.string(),
  clear: z.boolean(),
  primary: z.boolean(),
});
export const batchSchema = z.object({ sources: z.array(z.object({ number: z.number().int(), items: z.array(finding) })) });
export type Finding = z.infer<typeof finding>;
export type Doc = Finding & {
  posted: string | null;
  stamp: string;
  override: boolean;
  formal: string | null;
  issue?: string;
  target?: string;
};
export type Item = {
  id: string;
  class_id: string;
  assignment_id: string | null;
  doc: Doc;
  state: "active" | "cancelled" | "dismissed" | "review" | "merged";
  locked: boolean;
};
export type Source = { item_id: string; extraction_id: string; position: number; evidence: Finding };
export type Extraction = {
  id: string;
  classwork_id: string;
  file_id: string | null;
  fingerprint: string;
  historical: boolean;
  result: Finding[] | null;
  applied_at: string | null;
  attempts: number;
  claimed_at: string | null;
  claim: string | null;
};
export type Meta = Pick<Doc, "kind" | "mode" | "requirements" | "topics" | "override" | "time"> & {
  id: string;
  state: Item["state"];
  locked?: boolean;
};

export const instructions = `Read teacher posts or teacher files for one student's private planner. ${DATA_ONLY_RULE}
Return exactly one result per numbered source, including empty ones. Separate independent deliverables, tests, lessons, study materials, optional practice, reminders, updates and general information. Keep parts, rubric criteria, page/problem ranges and submission steps of one deliverable together as concise requirements. No answers. No inferred work from an example, past event, grade or worksheet questions alone. Use optional for conditional, absent-only, extra credit or optional tasks. Use reminder for supplies. Use assessment with in_class for tests without a hand-in. Type homework for non-assessment defaults. For each relevant item give a short specific title, topics, related titles only when supported, and a short exact supporting quote. Use primary=true only for the single main deliverable of a formal Classroom assignment, including a teacher file that gives its instructions. Always return the main deliverable for a dated assignment or quiz, even when only a title is present. An assignment without a due date can simply be notes or classwork. Do not infer a hand-in just from a label. Keep a test distinct from studying for it. Repeat mentions have intent mention. Explicit extensions, cancellations or reinstatements have kind update, the affected title, and corresponding intent. Never turn an update into new homework. Clear means unambiguous and directly supported. Use null for unstated dates and times. Copy date_phrase verbatim and resolve relative dates from the given posted date in school time to YYYY-MM-DD, clock times HH:mm. Never guess. For files extract evidence from the file itself, keeping the post as context.`;

export function stamp(row: ClassworkRow) {
  const day = row.edited_date || row.posted_date || "";
  return row.source_updated_at && Number.isFinite(Date.parse(row.source_updated_at)) && row.source_updated_at.slice(0, 10) === day
    ? new Date(row.source_updated_at).toISOString()
    : day;
}
export function compareDates(a: string, b: string) {
  if (!a || !b) return 0;
  return a.length === b.length ? a.localeCompare(b) : a.slice(0, 10).localeCompare(b.slice(0, 10));
}
export function resolveDate(f: Finding, posted: string | null) {
  const phrase = f.date_phrase?.trim().toLowerCase();
  if (phrase && /^(today|tonight|tomorrow)$/.test(phrase)) return posted ? addDays(posted, phrase === "tomorrow" ? 1 : 0) : null;
  const n = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(phrase ?? "");
  if (n >= 0) return posted ? addDays(posted, (n - weekday(posted) + 7) % 7) : null;
  return f.date && z.iso.date().safeParse(f.date).success ? f.date : null;
}
export function isTask(kind: Finding["kind"]) {
  return kind === "assignment" || kind === "assessment";
}

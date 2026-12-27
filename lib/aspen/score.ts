import type { AssignmentStatus } from "@/lib/types";

/** The gradebook entry a homework row is linked to, with its score at the latest reading. */
export type Gradebook = { course: string; title: string; due: string | null; score: string | null; taken_at: string };

export type ScoreKind = "graded" | "missing" | "exempt" | "none";

/**
 * What the gradebook's wording for a score means. It writes a mark as
 * "18/20 · 90%", missing work as "M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)",
 * excused work as "EX (Exempt)" and work not marked yet as "Ungraded".
 * Wording it does not recognise says nothing.
 */
export function scoreKind(score: string | null | undefined): ScoreKind {
  const s = (score ?? "").trim();
  if (!s || /^ungraded$/i.test(s)) return "none";
  if (/exempt/i.test(s)) return "exempt";
  if (/^M\b/.test(s) || /\bmissing\b/i.test(s)) return "missing";
  if (/^\d+(\.\d+)?\s*\/\s*\d/.test(s)) return "graded";
  return "none";
}

const plain = (n: string) => String(Number(n));

/** The score in a few words, for a line in a list. Null when the gradebook says nothing yet. */
export function scoreLabel(score: string | null | undefined): string | null {
  const kind = scoreKind(score);
  if (kind === "none") return null;
  if (kind === "exempt") return "Exempt";
  if (kind === "graded") return score!.trim();
  const counted = score!.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  return counted ? `Missing, ${plain(counted[1])}/${plain(counted[2])}` : "Missing";
}

/**
 * The one rule for a homework row's status. The gradebook comes first: a mark
 * or an exemption there closes the work whatever Classroom shows. Otherwise
 * Classroom decides, so work it shows as handed in is done even while the
 * gradebook still counts it as missing.
 */
export function resolveStatus(classroom: AssignmentStatus, score: string | null | undefined): AssignmentStatus {
  const kind = scoreKind(score);
  return kind === "graded" || kind === "exempt" ? "graded" : classroom;
}

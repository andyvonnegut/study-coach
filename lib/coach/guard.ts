import type { Feedback, WorkReview } from "./schema";

/**
 * Feedback says what to improve; the words are the student's to find. The
 * prompt asks for that, and this is the check that does not depend on the
 * prompt being obeyed: a quoted passage longer than a few words is wording
 * handed to the student unless it is already in something they have in front
 * of them (their own work, the worksheet, the teacher's instructions).
 */

/** Quoted runs up to this many words are a pointer ("the word 'because'"), not a sentence to copy. */
export const QUOTE_WORDS = 4;
const REMOVED = "(wording removed)";

const flat = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
// Straight and curly double quotes. Single quotes are left alone: they are mostly apostrophes.
const QUOTED = /["\u201C]([^"\u201C\u201D]{1,600})["\u201D]/g;

export function noSuppliedWording(text: string, known: string[]): { text: string; removed: number } {
  const have = known.map(flat).filter(Boolean);
  let removed = 0;
  const out = text.replace(QUOTED, (whole, inner: string) => {
    const words = flat(inner);
    if (!words || words.split(" ").length <= QUOTE_WORDS) return whole;
    if (have.some((k) => k.includes(words))) return whole;
    removed++;
    return REMOVED;
  });
  return { text: out.replace(/\s{2,}/g, " ").trim(), removed };
}

const clip = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  return stop > max * 0.5 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
};

/** The model's reply, cut to the promised size and with any supplied wording taken out. */
export function tidy(review: WorkReview, known: string[]): { feedback: Feedback; removed: number } {
  let removed = 0;
  const safe = (s: string, max: number) => {
    const r = noSuppliedWording(clip(s, max), known);
    removed += r.removed;
    return r.text;
  };
  const feedback: Feedback = {
    summary: safe(review.summary, 300),
    strengths: review.strengths.slice(0, 2).map((s) => safe(s, 300)).filter(Boolean),
    improve: review.improve.slice(0, 4).map((p) => ({ where: safe(p.where, 120), what: safe(p.what, 400), why: safe(p.why, 400) })).filter((p) => p.what),
    unanswered: review.unanswered.slice(0, 12).map((s) => safe(s, 80)).filter(Boolean),
  };
  return { feedback, removed };
}

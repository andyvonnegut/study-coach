/** How big a set made from lessons is. No server code here: the review picker in the browser uses it too. */

/** Up to this many lessons, the writer reads the lesson files themselves. */
export const FILES_DIRECT = 3;
export const MAX_LESSONS = 60;
/**
 * What sets have cost to write and check, measured in production: one written
 * from a lesson's own files about $0.80 (the photos are read too), and a review
 * written from outlines about $0.60 for each part of about ten questions.
 */
const EST_FROM_FILES_USD = 0.8;
const EST_PER_PART_USD = 0.6;

/** Up to 3 lessons: about 10 questions. 4 to 10: about 20. More: about 30. A part is about ten questions. */
export function sizeFor(lessons: number): { size: number; parts: number; est_usd: number } {
  const parts = lessons <= FILES_DIRECT ? 1 : lessons <= 10 ? 2 : 3;
  return { size: parts * 10, parts, est_usd: parts === 1 ? EST_FROM_FILES_USD : Number((parts * EST_PER_PART_USD).toFixed(2)) };
}

/** The least a new set costs: with less than this left of the day's limit, nothing new can be asked for. */
export const MIN_SET_USD = EST_FROM_FILES_USD;

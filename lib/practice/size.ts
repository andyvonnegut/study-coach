/** How big a set made from lessons is. No server code here: the review picker in the browser uses it too. */

/** Up to this many lessons, the writer reads the lesson files themselves. */
export const FILES_DIRECT = 3;
export const MAX_LESSONS = 60;
/** What writing and checking about ten questions has cost. */
export const EST_PER_PART_USD = 0.55;

/** Up to 3 lessons: about 10 questions. 4 to 10: about 20. More: about 30. A part is about ten questions. */
export function sizeFor(lessons: number): { size: number; parts: number; est_usd: number } {
  const parts = lessons <= FILES_DIRECT ? 1 : lessons <= 10 ? 2 : 3;
  return { size: parts * 10, parts, est_usd: Number((parts * EST_PER_PART_USD).toFixed(2)) };
}

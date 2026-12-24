export type QMeta = { id: string; skill_id: string | null; difficulty: number; is_spare: boolean; position: number };

/** Main questions in authored order (easy to hard). Spares wait on the bench. */
export function initialQueue(questions: QMeta[]): string[] {
  return questions.filter((q) => !q.is_spare).sort((a, b) => a.position - b.position).map((q) => q.id);
}

export type Outcome = { result: "correct" | "skipped" | "flagged"; hintLevel: number; tries: number };

/**
 * What comes after a question.
 * - Needed two or more hints (or skipped it): one extra question at the same
 *   level on the same skill, from the pre-verified spares, before moving up.
 * - Right on the first try with no hints: move up, skipping a following
 *   question that is the same skill at the same difficulty.
 */
export function nextQueue(
  current: QMeta,
  outcome: Outcome,
  remaining: string[],
  done: string[],
  all: QMeta[],
): { queue: string[]; inserted: string | null; skipped: string | null } {
  const byId = new Map(all.map((q) => [q.id, q]));
  let queue = [...remaining];
  let inserted: string | null = null;
  let skipped: string | null = null;

  const struggled = outcome.result === "skipped" || (outcome.result === "correct" && outcome.hintLevel >= 2);
  if (struggled && !current.is_spare) {
    const used = new Set([...done, ...remaining, current.id]);
    const spare = all
      .filter((q) => q.is_spare && q.skill_id === current.skill_id && !used.has(q.id))
      .sort((a, b) => Math.abs(a.difficulty - current.difficulty) - Math.abs(b.difficulty - current.difficulty))[0];
    if (spare) {
      queue = [spare.id, ...queue];
      inserted = spare.id;
    }
  }

  const aced = outcome.result === "correct" && outcome.tries === 1 && outcome.hintLevel === 0;
  if (aced && queue.length > 2) {
    const next = byId.get(queue[0]);
    if (next && !next.is_spare && next.skill_id === current.skill_id && next.difficulty <= current.difficulty) {
      skipped = next.id;
      queue = queue.slice(1);
    }
  }
  return { queue, inserted, skipped };
}

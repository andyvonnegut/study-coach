export type OptionEvaluation = { id: string; correct: boolean; reason?: string | null };

/**
 * A multiple-choice question passes only if the independent verifier judged
 * every option, found exactly one correct, and that one is the keyed option.
 */
export function checkExactlyOneCorrect(
  optionIds: string[],
  evaluations: OptionEvaluation[],
  keyedId: string,
): { ok: boolean; reason: string } {
  const unique = new Set(optionIds);
  if (unique.size !== optionIds.length) return { ok: false, reason: "duplicate option ids" };
  if (optionIds.length < 2) return { ok: false, reason: "fewer than two options" };
  if (!unique.has(keyedId)) return { ok: false, reason: `keyed option ${keyedId} is not one of the options` };
  const byId = new Map(evaluations.map((e) => [e.id, e]));
  const missing = optionIds.filter((id) => !byId.has(id));
  if (missing.length) return { ok: false, reason: `verifier did not evaluate option(s) ${missing.join(", ")}` };
  const correct = optionIds.filter((id) => byId.get(id)!.correct);
  if (correct.length === 0) return { ok: false, reason: "verifier found no correct option" };
  if (correct.length > 1)
    return { ok: false, reason: `more than one correct option: ${correct.join(", ")}` };
  if (correct[0] !== keyedId)
    return { ok: false, reason: `verifier chose ${correct[0]} but the key says ${keyedId}` };
  return { ok: true, reason: "exactly one correct option, matching the key" };
}

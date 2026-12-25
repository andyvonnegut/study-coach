import { db, must } from "@/lib/supabase/admin";
import type { QuestionSetRow } from "@/lib/types";

/**
 * Writing a set takes minutes, and three things can start it: the button, the
 * page that waits for it, and the daily pipeline. Whoever is working on a set
 * marks it; the mark expires a little after the longest a server call can run,
 * so a call that died does not hold the set for good.
 */
export const CLAIM_MS = 315_000;

export const claimed = (set: Pick<QuestionSetRow, "building_since">, now: Date = new Date()): boolean =>
  Boolean(set.building_since) && now.getTime() - Date.parse(set.building_since!) < CLAIM_MS;

/**
 * Take the set, or learn that someone else has it. Each update only matches a
 * row that is still free, so of two calls arriving together one gets nothing.
 */
export async function claimSet(id: string): Promise<boolean> {
  const mine = { building_since: new Date().toISOString() };
  const free = must(await db().from("question_sets").update(mine).eq("id", id).is("building_since", null).select("id"), "claim") as { id: string }[];
  if (free.length) return true;
  // a mark left by a call that died
  const stale = new Date(Date.now() - CLAIM_MS).toISOString();
  const taken = must(await db().from("question_sets").update(mine).eq("id", id).lt("building_since", stale).select("id"), "claim") as { id: string }[];
  return taken.length > 0;
}

export async function releaseSet(id: string): Promise<void> {
  await db().from("question_sets").update({ building_since: null }).eq("id", id);
}

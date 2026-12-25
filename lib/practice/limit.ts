import { localDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { QuestionSetRow } from "@/lib/types";

/**
 * What the student may spend in one day on practice he asks for. Sets the
 * pipeline plans for new lessons are not his asking and are not counted; the
 * monthly cap in lib/llm.ts applies to everything, on top of this.
 */
export const DEFAULT_DAILY_USD = 4;

export async function dailyLimitUsd(): Promise<number> {
  const { data } = await db().from("settings").select("asked_sets_daily_usd").eq("id", 1).maybeSingle();
  const value = Number((data as { asked_sets_daily_usd?: number | string | null } | null)?.asked_sets_daily_usd);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_DAILY_USD;
}

type Asked = Pick<QuestionSetRow, "id" | "status" | "requested_at" | "build">;

/**
 * Today's spend on sets he asked for: what each has really cost so far, and
 * for one still being written, its estimate if that is more (the bill arrives
 * minutes after the button is pressed).
 */
export function spentOn(sets: Asked[], usage: { set_id: string | null; cost_usd: number | string }[]): number {
  let total = 0;
  for (const set of sets) {
    const actual = usage.filter((u) => u.set_id === set.id).reduce((sum, u) => sum + Number(u.cost_usd), 0);
    total += set.status === "draft" ? Math.max(actual, set.build?.est_usd ?? 0) : actual;
  }
  return total;
}

export async function allowance(studentId: string, timezone: string, now: Date = new Date()): Promise<{ limit: number; spent: number; left: number }> {
  const limit = await dailyLimitUsd();
  const since = new Date(now.getTime() - 36 * 3_600_000).toISOString();
  const recent = must(
    await db().from("question_sets").select("id, status, requested_at, build").eq("requested_by", studentId).gte("requested_at", since),
    "asked sets",
  ) as Asked[];
  const today = localDate(timezone, now);
  const mine = recent.filter((s) => s.requested_at && localDate(timezone, new Date(s.requested_at)) === today);
  const usage = mine.length
    ? (must(await db().from("llm_usage").select("set_id, cost_usd").in("set_id", mine.map((s) => s.id)), "set usage") as { set_id: string | null; cost_usd: number | string }[])
    : [];
  const spent = spentOn(mine, usage);
  return { limit, spent, left: Math.max(0, limit - spent) };
}

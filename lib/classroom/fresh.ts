import { createElement } from "react";
import { ClassroomAlert } from "@/emails/ClassroomAlert";
import { localDate } from "@/lib/dates";
import { sendOnce, type SendResult } from "@/lib/email";
import { env } from "@/lib/env";
import { db, must } from "@/lib/supabase/admin";
import type { ClassroomRunRow } from "@/lib/types";

/** A reading older than this by the time of the daily run means today's was missed. */
export const STALE_HOURS = 20;

export type Freshness = {
  /** A collector has reported in at least once. Until then there is nothing to miss. */
  configured: boolean;
  last: ClassroomRunRow | null;
  lastOk: ClassroomRunRow | null;
  stale: boolean;
  what: string | null;
};

export async function classroomFreshness(now: Date = new Date()): Promise<Freshness> {
  const runs = must(await db().from("classroom_runs").select("*").order("received_at", { ascending: false }).limit(20), "classroom runs") as ClassroomRunRow[];
  const last = runs[0] ?? null;
  const lastOk = runs.find((r) => r.ok) ?? null;
  if (!last) return { configured: false, last, lastOk, stale: false, what: null };
  const ageHours = lastOk ? (now.getTime() - Date.parse(lastOk.received_at)) / 3_600_000 : Infinity;
  if (ageHours <= STALE_HOURS) return { configured: true, last, lastOk, stale: false, what: null };
  const what = !last.ok
    ? `The last attempt failed: ${last.error ?? "no reason given"}.`
    : `Nothing has come in from the ${last.collector === "browser" ? "computer that reads Classroom" : "Classroom script"} for ${Math.round(ageHours)} hours.`;
  return { configured: true, last, lastOk, stale: true, what };
}

const when = (iso: string, tz: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const FIXES: Record<string, string[]> = {
  browser: [
    "Is the computer that reads Classroom switched on and awake?",
    "If the student was signed out of Google there, run `npm run classroom -- login` on it and sign in again.",
    "To try right now, run `npm run classroom` on it.",
  ],
  apps_script: ["Open the Classroom script at script.google.com in the student's account and look under Executions for the error.", "If Google asks for permission again, run the script once by hand and allow it."],
};

/**
 * Called by the daily run. When today's reading is missing, every parent gets
 * one email saying so (once per day, however often this is called).
 */
export async function alertIfStale(now: Date = new Date()): Promise<{ stale: boolean; results: SendResult[] }> {
  const f = await classroomFreshness(now);
  if (!f.stale) return { stale: false, results: [] };
  const tz = "America/New_York";
  const results: SendResult[] = [];
  for (const [email, role] of env.allowedEmails()) {
    if (role !== "parent") continue;
    results.push(
      await sendOnce({
        kind: "classroom_stale",
        to: email,
        subject: "Google Classroom was not read today",
        identity: [localDate(tz, now)],
        body: createElement(ClassroomAlert, { what: f.what ?? "", lastRead: f.lastOk ? when(f.lastOk.received_at, tz) : null, fix: FIXES[f.last?.collector ?? ""] ?? [], appUrl: env.appUrl() }),
      }),
    );
  }
  return { stale: true, results };
}

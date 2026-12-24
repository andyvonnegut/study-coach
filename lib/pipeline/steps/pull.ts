import { db } from "@/lib/supabase/admin";
import { createImport } from "@/lib/ingest";
import { PULL_SOURCES } from "@/lib/ingest/registry";
import type { PullSettings } from "@/lib/ingest/types";
import type { StepResult } from "../types";

/** Fetch every configured pull source and store what came back as raw imports. */
export async function pullStep(): Promise<StepResult> {
  const { data } = await db().from("settings").select("gdoc_id, sheet_csv_url, ics_url").eq("id", 1).maybeSingle();
  const settings: PullSettings = { gdoc_id: data?.gdoc_id ?? null, sheet_csv_url: data?.sheet_csv_url ?? null, ics_url: data?.ics_url ?? null };
  const result: StepResult = { counts: { fetched: 0, new: 0, unchanged: 0 }, errors: [], more: false };
  for (const source of PULL_SOURCES) {
    try {
      const items = await source.pull!(settings);
      if (items === null) continue; // not configured
      result.counts.fetched++;
      for (const item of items) {
        const { duplicate } = await createImport(item);
        result.counts[duplicate ? "unchanged" : "new"]++;
      }
    } catch (e) {
      result.errors.push(`${source.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}

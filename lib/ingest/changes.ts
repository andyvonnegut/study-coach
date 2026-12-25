import { callStructured } from "@/lib/llm";
import { changesPrompt } from "@/lib/prompts";
import { ChangesSchema } from "@/lib/schemas";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassDayRow, ClassRow } from "@/lib/types";
import { identifiesAssignment, matchExisting } from "./dedupe";
import type { IncomingAssignment } from "./types";

export type ChangeVerdict = {
  /** candidate index -> id of the existing assignment it is the same work as */
  sameAs: Map<number, string>;
  /** whether today's material says something new about what the class is studying */
  contextChanged: boolean | null;
  summary: string;
  usedModel: boolean;
};

/**
 * Decide what in today's material for one class is actually new.
 * Exact matches (Classroom link, or same title and date) are settled in code.
 * A model is asked only about what is left: items that match nothing by rule
 * while the class already has homework on record, and other class text that
 * differs from the previous day's.
 */
export async function judgeChanges(input: {
  cls: Pick<ClassRow, "id" | "name">;
  items: IncomingAssignment[];
  /** null when this import carries no "other" text to compare */
  text: { previous: string | null; today: string } | null;
  allowModel: boolean;
}): Promise<ChangeVerdict> {
  const existing = must(await db().from("assignments").select("*").eq("class_id", input.cls.id), "assignments") as AssignmentRow[];
  const unresolved: number[] = [];
  input.items.forEach((item, i) => {
    const incoming = { class_id: input.cls.id, title: item.title.trim(), due_date: item.due_date, source_url: item.source_url };
    // a Classroom link is identity on its own: no match means it really is new
    if (!matchExisting(existing, incoming) && !identifiesAssignment(item.source_url)) unresolved.push(i);
  });
  const textChanged = input.text !== null && input.text.previous !== null && input.text.previous.trim() !== input.text.today.trim();
  const askAboutItems = unresolved.length > 0 && existing.length > 0;
  const verdict: ChangeVerdict = { sameAs: new Map(), contextChanged: null, summary: "", usedModel: false };
  if (!input.allowModel || (!askAboutItems && !textChanged)) return verdict;

  const candidates = askAboutItems ? unresolved : [];
  // only work that is still live is worth comparing against
  const recorded = existing.filter((e) => !e.parent_mark).slice(-60);
  const out = await callStructured({
    purpose: "changes",
    tier: "light",
    promptVersion: changesPrompt.version,
    system: [{ type: "text", text: changesPrompt.system, cache_control: { type: "ephemeral" } }],
    content: changesPrompt.build({
      className: input.cls.name,
      existing: recorded.map((e) => ({ title: e.title, due_date: e.due_date, status: e.classroom_status ?? e.status })),
      candidates: candidates.map((i) => ({ title: input.items[i].title, due_date: input.items[i].due_date, description: input.items[i].description })),
      previousText: textChanged ? input.text!.previous : null,
      todayText: textChanged ? input.text!.today : null,
    }),
    schema: ChangesSchema,
    effort: "low",
    maxTokens: 4000,
    timeoutMs: 60_000,
  });
  verdict.usedModel = true;
  candidates.forEach((itemIndex, n) => {
    const same = out.candidates[n]?.same_as;
    const row = same ? recorded[same - 1] : undefined;
    if (row) verdict.sameAs.set(itemIndex, row.id);
  });
  if (textChanged) verdict.contextChanged = out.context_changed;
  verdict.summary = out.summary.trim().slice(0, 300);
  return verdict;
}

const RANK: Record<ClassDayRow["verdict"], number> = { unchanged: 0, minor: 1, context_changed: 2, new_work: 3 };

/** Record the result of comparing one class's material for one day. Several imports for the same day add up. */
export async function recordClassDay(input: { classId: string; day: string; created: number; updated: number; unchanged: number; contextChanged: boolean; summary: string }) {
  const verdict: ClassDayRow["verdict"] = input.created > 0 ? "new_work" : input.contextChanged ? "context_changed" : input.updated > 0 ? "minor" : "unchanged";
  const said = input.summary || [input.created ? `${input.created} new` : "", input.updated ? `${input.updated} updated` : "", input.unchanged ? `${input.unchanged} unchanged` : ""].filter(Boolean).join(", ");
  const summary = said || "No change.";
  const prev = (await db().from("class_days").select("*").eq("class_id", input.classId).eq("day", input.day).maybeSingle()).data as ClassDayRow | null;
  if (!prev) {
    await db().from("class_days").insert({ class_id: input.classId, day: input.day, verdict, context_changed: input.contextChanged, new_count: input.created, updated_count: input.updated, unchanged_count: input.unchanged, summary });
    return;
  }
  await db()
    .from("class_days")
    .update({
      verdict: RANK[verdict] > RANK[prev.verdict] ? verdict : prev.verdict,
      context_changed: prev.context_changed || input.contextChanged,
      new_count: prev.new_count + input.created,
      updated_count: prev.updated_count + input.updated,
      // re-reading the same day must not inflate the count of items merely seen again
      unchanged_count: Math.max(prev.unchanged_count, input.unchanged),
      // a later look that has nothing to say keeps what was said before
      summary: said && RANK[verdict] >= RANK[prev.verdict] && verdict !== "unchanged" ? summary : prev.summary,
      updated_at: new Date().toISOString(),
    })
    .eq("id", prev.id);
}

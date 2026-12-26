import { randomUUID } from "node:crypto";
import { db, must } from "@/lib/supabase/admin";
import type { QuestionSetRow, SessionRow } from "@/lib/types";
import { lessonIdsOf } from "./lessons";

// The original keeps its planning key so the daily planner never schedules it
// twice. The existing unique constraint allows one replacement per version.
const prefix = "replacement:";
export function replaces(set: Pick<QuestionSetRow, "plan_key">) {
  return set.plan_key?.startsWith(prefix) ? set.plan_key.slice(prefix.length) : null;
}

export async function replacementFor(id: string) {
  return must(await db().from("question_sets").select("*").eq("plan_key", prefix + id).maybeSingle(), "replacement") as QuestionSetRow | null;
}

/** Stage outside the draft queue until all lesson references are present. An
 * interrupted request cannot expose a half-built draft to a paid worker. */
export async function queueReplacement(source: QuestionSetRow, note: string): Promise<QuestionSetRow> {
  const previous = await replacementFor(source.id);
  if (previous && previous.status !== "retired") return previous;
  if (source.status !== "ready" && source.status !== "verified" && !previous) throw new Error("This version is no longer available to replace.");
  const lessons = source.build ? await lessonIdsOf(source.id) : [];
  if (source.build && !lessons.length) throw new Error("Missing lesson references.");

  const { class_id, assignment_id, review_topic, kind, title, target_date, build } = source;
  const staged = must(await db().from("question_sets").insert({
    class_id, assignment_id, review_topic, kind, title, target_date,
    status: "retired", plan_key: `staging:${randomUUID()}`, regenerate_note: note || null,
    ...(build ? { build: { size: build.size, parts: build.parts, est_usd: build.est_usd } } : {}),
  }).select("id").single(), "stage replacement") as { id: string };
  let published = false;
  try {
    if (lessons.length) must(await db().from("question_set_lessons").insert(lessons.map((classwork_id) => ({ set_id: staged.id, classwork_id }))).select("set_id"), "copy lessons");
    // A failed or explicitly retired draft no longer occupies the unique key.
    if (previous) must(await db().from("question_sets").update({ plan_key: `archived:${previous.id}`, needs_parent_review: false }).eq("id", previous.id).eq("status", "retired").select("id"), "archive failed replacement");
    const result = await db().from("question_sets").update({ status: "draft", plan_key: prefix + source.id }).eq("id", staged.id).select("*").single();
    if (result.error) {
      const concurrent = await replacementFor(source.id);
      if (concurrent) return concurrent;
      throw new Error(result.error.message);
    }
    published = true;
    // A rejected set was never playable. Keep all ready sets and their sessions
    // intact, including when writing or checking the replacement later fails.
    if (source.status === "verified") await db().from("question_sets").update({ status: "retired", needs_parent_review: false }).eq("id", source.id).eq("status", "verified");
    return result.data as QuestionSetRow;
  } finally {
    if (!published) await db().from("question_sets").delete().eq("id", staged.id).eq("status", "retired");
  }
}

/** Replacement drafts do not displace a playable set. Once ready, the library
 * offers a choice to switch. Recommendations keep the active version until the
 * student finishes it or starts the new one. No session history is deleted. */
export function currentVersions(sets: QuestionSetRow[], sessions: SessionRow[], offerSwitch: boolean) {
  const ready = new Map(sets.filter((s) => s.status === "ready").map((s) => [s.id, s]));
  const superseded = new Set([...ready.values()].map(replaces));
  const active = new Set(sessions.filter((s) => s.state === "active").map((s) => s.set_id));
  const started = new Set(sessions.map((s) => s.set_id));
  const visible = new Set<string>();
  for (const latest of ready.values()) {
    if (superseded.has(latest.id)) continue;
    // Walk back through unstarted replacements to the most recent version
    // actually used. Keep it as the recommendation only if still in progress.
    let current = latest;
    while (!started.has(current.id)) {
      const previous = ready.get(replaces(current) ?? "");
      if (!previous) break;
      current = previous;
    }
    if (active.has(current.id)) visible.add(current.id);
    if (offerSwitch || !active.has(current.id)) visible.add(latest.id);
  }
  return sets.filter((s) => s.status !== "ready" || visible.has(s.id));
}

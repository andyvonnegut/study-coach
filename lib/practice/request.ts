import { HttpError } from "@/lib/auth";
import { getLlmStatus } from "@/lib/llm";
import { friendlyLlmMessage } from "@/lib/llm-errors";
import { db, must } from "@/lib/supabase/admin";
import type { ClassRow, CurriculumNoteRow, Profile, QuestionSetRow, SetBuild } from "@/lib/types";
import { canAssign, canPractise, loadLessons, MAX_LESSONS, selectionKey, setTitle, sizeFor } from "./lessons";
import { current, setsFor } from "./library";
import { allowance } from "./limit";

export const LIMIT_MESSAGE = "Today's limit for new practice is reached. Sets you already have still work.";

/**
 * The student asks for practice on one lesson, or a review of several from one
 * class. The same lessons give the same set back; `fresh` asks for new
 * questions once the set he has is finished with.
 *
 * `parent` is the id of a parent assigning it instead. That is the parent's own
 * choice, so it is not counted against what the student may ask for in a day;
 * the monthly cap applies to it like everything else. A parent can choose
 * anything the curriculum says the class studied, and the set is written to
 * teach it (`build.teach`).
 */
export async function requestSet(profile: Pick<Profile, "id" | "timezone">, lessonIds: string[], opts: { fresh?: boolean; parent?: string } = {}): Promise<{ set: QuestionSetRow; created: boolean }> {
  const ids = [...new Set(lessonIds)];
  if (!ids.length) throw new HttpError(400, "Pick at least one lesson.");
  if (ids.length > MAX_LESSONS) throw new HttpError(400, `Pick at most ${MAX_LESSONS} lessons.`);
  const { rows, files } = await loadLessons(ids);
  if (rows.length !== ids.length) throw new HttpError(404, "One of those lessons isn't there any more.");
  const classIds = [...new Set(rows.map((r) => r.class_id))];
  if (classIds.length !== 1) throw new HttpError(400, "Pick lessons from one class.");
  const cls = (await db().from("classes").select("*").eq("id", classIds[0]).maybeSingle()).data as ClassRow | null;
  if (!cls?.active) throw new HttpError(400, "That class is switched off.");
  const notes = opts.parent ? (must(await db().from("curriculum_notes").select("classwork_id, activity").in("classwork_id", ids), "curriculum notes") as Pick<CurriculumNoteRow, "classwork_id" | "activity">[]) : [];
  const bare = rows.find((r) => (opts.parent ? !canAssign(r, files, notes.find((n) => n.classwork_id === r.id)) : !canPractise(r, files)));
  if (bare) throw new HttpError(400, `"${bare.title}" has nothing to practise from.`);

  const before = await setsFor(ids);
  const existing = current(before);
  if (existing && existing.status !== "retired") {
    if (!opts.fresh) return { set: existing, created: false };
    if (existing.status === "draft") throw new HttpError(409, "That practice is still being written.");
  }

  const size = sizeFor(rows.length);
  if (!opts.parent) {
    const { left } = await allowance(profile.id, profile.timezone);
    if (left < size.est_usd) throw new HttpError(429, LIMIT_MESSAGE);
  }
  const status = await getLlmStatus();
  if (status) throw new HttpError(503, friendlyLlmMessage(status.code, opts.parent ? "parent" : "student"));

  const base = selectionKey(ids);
  const build: SetBuild = { size: size.size, parts: size.parts, est_usd: size.est_usd, ...(opts.parent ? { teach: true } : {}) };
  const row = {
    class_id: cls.id,
    kind: rows.length === 1 ? "lesson" : "mixed",
    title: setTitle(rows),
    status: "draft",
    requested_by: opts.parent ?? profile.id,
    requested_at: new Date().toISOString(),
    build,
  };
  // The first set for a selection has the plain key; later ones are numbered.
  const keys = before.length ? [`${base}:v${before.length + 1}`, `${base}:v${before.length + 1}-${Date.now()}`] : [base, `${base}:v2-${Date.now()}`];
  let set: QuestionSetRow | null = null;
  let problem = "";
  for (const plan_key of keys) {
    const { data, error } = await db().from("question_sets").insert({ ...row, plan_key }).select("*").single();
    if (!error && data) {
      set = data as QuestionSetRow;
      break;
    }
    problem = error?.message ?? "no row";
    if (!/duplicate|unique/i.test(problem)) break;
  }
  if (!set) throw new Error(`new practice set: ${problem}`);
  must(await db().from("question_set_lessons").insert(ids.map((classwork_id) => ({ set_id: set.id, classwork_id }))).select("set_id"), "set lessons");
  return { set, created: true };
}

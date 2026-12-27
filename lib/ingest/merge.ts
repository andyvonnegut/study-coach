import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassContextRow, ClassDayRow, ClassRow, SkillRow } from "@/lib/types";
import { dedupeKey, matchExisting } from "./dedupe";

/**
 * Fold one class into another (the same class that turned up under two
 * names). Everything recorded for `fromId` moves to `intoId`; the emptied
 * class row is then removed and its name kept as an alias.
 */
export async function mergeClasses(fromId: string, intoId: string): Promise<{ moved: number; merged: number }> {
  if (fromId === intoId) throw new Error("Pick two different classes.");
  const classes = must(await db().from("classes").select("*").in("id", [fromId, intoId]), "classes") as ClassRow[];
  const from = classes.find((c) => c.id === fromId);
  const into = classes.find((c) => c.id === intoId);
  if (!from || !into) throw new Error("Class not found.");

  // Homework: an item both classes have becomes one row (the older one, with the newer status).
  const theirs = must(await db().from("assignments").select("*").eq("class_id", fromId), "assignments") as AssignmentRow[];
  const ours = must(await db().from("assignments").select("*").eq("class_id", intoId), "assignments") as AssignmentRow[];
  let moved = 0;
  let merged = 0;
  for (const a of theirs) {
    const match = matchExisting(ours, { class_id: intoId, title: a.title, due_date: a.due_date, source_url: a.source_url }) as AssignmentRow | null;
    if (match) {
      const newer = (a.last_seen ?? "") >= (match.last_seen ?? "") ? a : match;
      await db().from("question_sets").update({ assignment_id: match.id }).eq("assignment_id", a.id);
      await db().from("homework_changes").update({ assignment_id: match.id, class_id: intoId }).eq("assignment_id", a.id);
      await db().from("assignments").delete().eq("id", a.id);
      must(
        await db()
          .from("assignments")
          .update({
            status: newer.status,
            classroom_status: newer.classroom_status ?? match.classroom_status ?? null,
            description: match.description || a.description,
            due_date: match.due_date ?? a.due_date,
            source_url: match.source_url ?? a.source_url,
            materials: [...new Set([...match.materials, ...a.materials])],
            posted_date: match.posted_date ?? a.posted_date ?? null,
            points: newer.points ?? null,
            grade: newer.grade ?? null,
            note: newer.note ?? null,
            fingerprint: newer.fingerprint ?? null,
            last_seen: newer.last_seen,
            student_done_at: match.student_done_at ?? a.student_done_at ?? null,
            gradebook: match.gradebook ?? a.gradebook ?? null,
            parent_mark: match.parent_mark ?? a.parent_mark ?? null,
            parent_mark_at: match.parent_mark_at ?? a.parent_mark_at ?? null,
            source_import_ids: [...new Set([...match.source_import_ids, ...a.source_import_ids])],
            dedupe_key: dedupeKey({ class_id: intoId, title: match.title, due_date: match.due_date ?? a.due_date, source_url: match.source_url ?? a.source_url }),
          })
          .eq("id", match.id)
          .select("id")
          .single(),
        "merge assignment",
      );
      merged++;
    } else {
      const row = must(
        await db().from("assignments").update({ class_id: intoId, dedupe_key: dedupeKey({ class_id: intoId, title: a.title, due_date: a.due_date, source_url: a.source_url }) }).eq("id", a.id).select("*").single(),
        "move assignment",
      ) as AssignmentRow;
      ours.push(row);
      moved++;
    }
  }
  await db().from("homework_changes").update({ class_id: intoId }).eq("class_id", fromId);
  // Classwork: one row per Classroom item. An item both classes hold keeps ours.
  const ourWork = must(await db().from("classwork").select("external_id").eq("class_id", intoId), "classwork") as { external_id: string }[];
  const theirWork = must(await db().from("classwork").select("id, external_id").eq("class_id", fromId), "classwork") as { id: string; external_id: string }[];
  for (const w of theirWork) {
    if (ourWork.some((o) => o.external_id === w.external_id)) await db().from("classwork").delete().eq("id", w.id);
    else await db().from("classwork").update({ class_id: intoId }).eq("id", w.id);
  }
  await db().from("imports").update({ class_id: intoId }).eq("class_id", fromId);
  await db().from("question_sets").update({ class_id: intoId }).eq("class_id", fromId);

  // Skills: same name becomes one skill.
  const theirSkills = must(await db().from("skills").select("*").eq("class_id", fromId), "skills") as SkillRow[];
  const ourSkills = must(await db().from("skills").select("*").eq("class_id", intoId), "skills") as SkillRow[];
  for (const s of theirSkills) {
    const twin = ourSkills.find((o) => o.name.toLowerCase() === s.name.toLowerCase());
    if (!twin) {
      await db().from("skills").update({ class_id: intoId }).eq("id", s.id);
      continue;
    }
    await db().from("questions").update({ skill_id: twin.id }).eq("skill_id", s.id);
    await db().from("mastery").delete().eq("skill_id", s.id);
    await db().from("skills").delete().eq("id", s.id);
  }

  // Class notes: theirs continue the version history after ours.
  const ourNotes = must(await db().from("class_context").select("*").eq("class_id", intoId), "notes") as ClassContextRow[];
  const theirNotes = (must(await db().from("class_context").select("*").eq("class_id", fromId), "notes") as ClassContextRow[]).sort((a, b) => a.version - b.version);
  let version = Math.max(0, ...ourNotes.map((n) => n.version));
  for (const n of theirNotes) await db().from("class_context").update({ class_id: intoId, version: ++version }).eq("id", n.id);

  const ourDays = must(await db().from("class_days").select("*").eq("class_id", intoId), "days") as ClassDayRow[];
  const theirDays = must(await db().from("class_days").select("*").eq("class_id", fromId), "days") as ClassDayRow[];
  for (const d of theirDays) {
    const twin = ourDays.find((o) => o.day === d.day);
    if (!twin) {
      await db().from("class_days").update({ class_id: intoId }).eq("id", d.id);
      continue;
    }
    await db().from("class_days").update({ new_count: twin.new_count + d.new_count, updated_count: twin.updated_count + d.updated_count, context_changed: twin.context_changed || d.context_changed, verdict: d.new_count > 0 ? "new_work" : twin.verdict }).eq("id", twin.id);
    await db().from("class_days").delete().eq("id", d.id);
  }

  must(await db().from("schoolwork_items").update({class_id:intoId}).eq("class_id",fromId),"move normalized schoolwork");
  const { error } = await db().from("classes").delete().eq("id", fromId);
  if (error) throw new Error(`Could not remove the merged class: ${error.message}`);
  const aliases = [...new Set([...(into.aliases ?? []), from.name, ...(from.aliases ?? [])])].filter((a) => a.toLowerCase() !== into.name.toLowerCase());
  await db()
    .from("classes")
    .update({ aliases, external_id: into.external_id ?? from.external_id ?? null, teacher: into.teacher ?? from.teacher, active: into.active || from.active })
    .eq("id", intoId);
  return { moved, merged };
}

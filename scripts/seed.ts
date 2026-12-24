/**
 * Seed a fresh project so the whole flow can be tried straight away.
 *
 *   npm run seed            (reads .env.local)
 *
 * Creates an Algebra 1 class with the inequalities unit, a few sample imports
 * and one hand-written, pre-checked practice set, then runs the daily pipeline
 * so the model reads the imports and writes its own sets. Safe to run again:
 * everything is keyed, so nothing is duplicated. All content is made up.
 */
import { addDays, localDate } from "@/lib/dates";
import { createImport, ensureClass } from "@/lib/ingest";
import { ensureSkill, insertDraft } from "@/lib/pipeline/steps/author";
import { latestContext } from "@/lib/pipeline/steps/refine";
import { runPipeline } from "@/lib/pipeline/run";
import { draftFromAuthored } from "@/lib/questions/authored";
import { staticChecks } from "@/lib/questions/verify";
import { SEED_QUESTIONS, SEED_SKILLS, seedImports } from "@/lib/seed/inequalities";
import { db, must } from "@/lib/supabase/admin";

const PLAN_KEY = "seed:inequalities-warm-up";

async function main() {
  const today = localDate("America/New_York");
  console.log("Seeding…");

  const cls = await ensureClass("Algebra 1", { teacher: "Ms. Rivera", subject: "Math", active: true });
  if (!cls.active) await db().from("classes").update({ active: true }).eq("id", cls.id);
  for (const s of SEED_SKILLS) await ensureSkill(cls.id, s);

  if (!(await latestContext(cls.id))) {
    must(
      await db().from("class_context").insert({
        class_id: cls.id,
        version: 1,
        doc: {
          current_unit: "Unit 5: Inequalities",
          topics_covered: ["One-step and two-step inequalities", "Variables on both sides", "Word problems with sensible rounding", "Compound inequalities", "Absolute value inequalities", "Graphing on a number line", "Graphing linear inequalities on the coordinate plane"],
          skills: SEED_SKILLS,
          textbook: null,
          teacher_question_styles: ["Solve, then graph the solution, then check one value"],
          upcoming_assessments: [{ title: "Unit 5 Test: Inequalities", date: addDays(today, 6) }],
          student_strengths: [],
          recurring_mistakes: [],
          notes: [],
        },
        pinned: [],
        unsure: [],
        change_note: "Starting point from the seed script.",
        trigger: "seed",
      }).select("id").single(),
      "seed context",
    );
    console.log("  class context v1");
  }

  const existing = must(await db().from("question_sets").select("id").eq("plan_key", PLAN_KEY).limit(1), "seed set") as { id: string }[];
  if (existing.length) {
    console.log("  hand-written set already there");
  } else {
    const set = must(
      await db().from("question_sets").insert({ class_id: cls.id, kind: "spaced_review", title: "Inequalities warm-up", review_topic: "Unit 5: Inequalities", status: "draft", target_date: today, plan_key: PLAN_KEY, context_version: 1 }).select("id").single(),
      "seed set",
    ) as { id: string };
    let position = 0;
    for (const q of SEED_QUESTIONS) {
      const { draft, problems } = draftFromAuthored(q);
      const notes = draft ? staticChecks(draft) : problems;
      if (!draft || notes.length) throw new Error(`Seed question failed its checks: ${q.prompt} -> ${notes.join("; ")}`);
      const id = await insertDraft(set.id, cls.id, draft, position++, { prompt_version: "seed-v1", model: "hand-written" });
      await db().from("questions").update({ verification_status: "verified" }).eq("id", id);
      await db().from("question_secrets").update({ verifier_notes: "Hand-written seed question; automatic checks passed." }).eq("question_id", id);
    }
    await db().from("question_sets").update({ status: "ready" }).eq("id", set.id);
    console.log(`  hand-written set: ${SEED_QUESTIONS.length} questions, ready`);
  }

  const sample = seedImports({ in2: addDays(today, 2), in4: addDays(today, 4), in6: addDays(today, 6) });
  // hashOf leaves the dates out, so re-running on a later day doesn't add the samples again
  const made = [
    await createImport({ source: "seed", classId: cls.id, rawText: sample.paste, hashOf: "seed:paste:v1" }),
    ...(await Promise.all(sample.items.map((item, i) => createImport({ source: "json", classId: cls.id, rawJson: item, hashOf: `seed:item:${i}:v1` })))),
  ];
  console.log(`  sample imports: ${made.filter((m) => !m.duplicate).length} new, ${made.filter((m) => m.duplicate).length} already there`);

  if (process.argv.includes("--no-pipeline")) return console.log("Skipped the pipeline (--no-pipeline).");
  console.log("Running the pipeline (reads the imports, writes and verifies practice sets; a few minutes)…");
  for (let pass = 1; pass <= 6; pass++) {
    const run = await runPipeline("seed", { remind: false });
    for (const [name, step] of Object.entries(run.steps)) {
      const counts = Object.entries(step?.counts ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ");
      console.log(`  pass ${pass} ${name}: ${counts || "nothing to do"}`);
      for (const e of step?.errors ?? []) console.log(`      ! ${e}`);
    }
    if (run.status === "failed") {
      console.log(`Pipeline stopped: ${run.error}`);
      console.log("The hand-written set is ready, so the student flow still works. Fix the problem and press Run now in Settings.");
      return;
    }
    if (run.status === "done") break;
  }
  console.log("Done. Sign in and try it.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

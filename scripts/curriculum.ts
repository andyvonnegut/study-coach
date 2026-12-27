/**
 * The Curriculum page's summaries, by hand. Nothing else in the pipeline runs here.
 *   npm run curriculum                      how many posts are waiting, per class
 *   npm run curriculum -- --preview [name]  read one batch of a class and print the notes; nothing is stored
 *   npm run curriculum -- --apply           write every missing note (stops at CURRICULUM_MONTHLY_USD)
 */
import { ask, curriculumStep, loadCourse, nextBatch } from "@/lib/curriculum/notes";
import { monthUsage } from "@/lib/llm";
import { classifyLlmError, PIPELINE_STOP } from "@/lib/llm-errors";
import { db, must } from "@/lib/supabase/admin";

async function run() {
  // Vercel masks sensitive values in exports. Support the project's local Claude alias.
  if (process.env.claude_API_KEY && (process.env.ANTHROPIC_API_KEY?.trim().length ?? 0) < 24) process.env.ANTHROPIC_API_KEY = process.env.claude_API_KEY;
  const args = process.argv.slice(2);
  const classes = must(await db().from("classes").select("id, name, subject").order("name")) as { id: string; name: string; subject: string | null }[];
  const before = await monthUsage();
  let waiting = 0;
  for (const cls of classes) {
    const course = await loadCourse(cls);
    waiting += course.jobs.length;
    if (course.jobs.length) console.log({ class: cls.name, waiting: course.jobs.length, withFiles: course.jobs.filter((j) => j.files.length).length });
  }
  console.log({ waiting, monthSpendUSD: before.total.toFixed(2) });

  if (args.includes("--preview")) {
    const name = args[args.indexOf("--preview") + 1];
    const cls = classes.find((c) => c.name === name) ?? classes[0];
    const course = await loadCourse(cls);
    const batch = nextBatch(course);
    if (!batch.length) return console.log("Nothing is waiting for", cls.name);
    const { notes, read } = await ask(course, batch, true);
    for (const [i, n] of notes.entries()) console.log({ post: batch[i].row.title, filesRead: read[i], chapter: n.chapter, section: n.section, activity: n.activity, summary: n.summary });
  } else if (args.includes("--apply")) {
    for (let pass = 1; pass <= 200; pass++) {
      const started = Date.now();
      let stopped: string | null = null;
      const r = await curriculumStep({
        outOfTime: () => Date.now() - started > 240_000,
        blockIfFatal(e) {
          const err = classifyLlmError(e);
          if (!PIPELINE_STOP.includes(err.code)) return false;
          stopped = err.code;
          return true;
        },
      });
      console.log({ pass, ...r.counts, problems: r.errors.length, stopped });
      if (r.errors.length) console.log(r.errors.slice(0, 5));
      if (stopped || !r.more || r.counts.written === 0) break;
    }
  } else return;
  console.log({ spendDeltaUSD: ((await monthUsage()).total - before.total).toFixed(3) });
}

run().catch((e) => {
  console.error("Stopped:", classifyLlmError(e).code);
  process.exitCode = 1;
});

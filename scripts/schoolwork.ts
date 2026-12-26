/** Administrative backfill. No reminders or other pipeline steps are run here. */
import { localDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import { commit, loadCourse, processCourse } from "@/lib/schoolwork/process";
import { costUsd, modelFor, monthUsage } from "@/lib/llm";
import { classifyLlmError } from "@/lib/llm-errors";

async function run() {
  const apply = process.argv.includes("--apply");
  // Vercel may mask sensitive values in exports. Support the project's local Claude alias.
  if (process.env.claude_API_KEY && (process.env.ANTHROPIC_API_KEY?.trim().length ?? 0) < 24) {
    process.env.ANTHROPIC_API_KEY = process.env.claude_API_KEY;
  }
  const preview = process.argv.includes("--preview");
  const tz = must(await db().from("profiles").select("timezone").eq("role", "student").limit(1)) as { timezone: string }[];
  const today = localDate(tz[0]?.timezone ?? "America/New_York");
  const classes = must(await db().from("classes").select("id").eq("active", true).order("id")) as { id: string }[];
  const initial = await monthUsage();
  let posts = 0,
    files = 0,
    input = 0;
  for (const c of classes) {
    const course = await loadCourse(c.id, today);
    for (const j of course.jobs) {
      if (j.file) files++;
      else posts++;
      if (!j.cache?.result) input += j.post.description.length / 3 + 700 + (j.file ? 20000 : 0);
    }
  }
  const estimate = costUsd(modelFor("light"), { input_tokens: Math.ceil(input * 2), output_tokens: 450 * (posts + files) });
  console.log({ posts, files, roughEstimateUSD: estimate.toFixed(3), monthSpendUSD: initial.total.toFixed(3) });
  if (!apply && !preview) return;
  for (const [n, c] of classes.entries()) {
    for (let round = 0; round < 100; round++) {
      const course = await loadCourse(c.id, today);
      if (!course.jobs.length) break;
      const { changes, left } = await processCourse(course, today, { preview: true, backfill: true });
      const created = changes.items.filter(
        (i) => !i.expected && !course.items.some((v) => v.id === i.id) && i.state === "active",
      ).length;
      const review = changes.items.filter((i) => i.state === "review").length;
      console.log({
        course: n + 1,
        batch: round + 1,
        created,
        matched: changes.sources.length - created - review,
        updates: changes.items.filter((i) => i.doc.override).length,
        review,
        left,
      });
      if (!apply || !changes.done.length) break;
      await commit(course, changes, today);
      if (!left) break;
    }
  }
  console.log({ spendDeltaUSD: ((await monthUsage()).total - initial.total).toFixed(3) });
}
run().catch((e) => {
  const err = classifyLlmError(e);
  console.error("Backfill stopped", err.code, "Check project credentials, usage limits and pending schoolwork batches.");
  process.exitCode = 1;
});

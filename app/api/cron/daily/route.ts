import { bearerOk, errorResponse, HttpError } from "@/lib/auth";
import { alertIfStale } from "@/lib/classroom/fresh";
import { env } from "@/lib/env";
import { runPipeline } from "@/lib/pipeline/run";
import { kickAwaiting } from "@/lib/practice/build";

export const maxDuration = 300;

/** Vercel Cron calls this once a day with "Authorization: Bearer $CRON_SECRET". */
export async function GET(request: Request) {
  try {
    if (!bearerOk(request, env.cronSecret())) throw new HttpError(401, "Unauthorized.");
    // If today's reading of Classroom never arrived, tell the parents before working from yesterday's.
    const classroom = await alertIfStale().catch((e) => ({ stale: false, results: [], error: e instanceof Error ? e.message : String(e) }));
    await kickAwaiting().catch((e) => console.error("start waiting sets", e));
    const run = await runPipeline("cron");
    await kickAwaiting().catch((e) => console.error("start waiting sets", e));
    return Response.json({ id: run.id, status: run.status, steps: run.steps, error: run.error, classroom });
  } catch (e) {
    return errorResponse(e);
  }
}

import { bearerOk, errorResponse, HttpError } from "@/lib/auth";
import { env } from "@/lib/env";
import { runPipeline } from "@/lib/pipeline/run";

export const maxDuration = 300;

/** Vercel Cron calls this once a day with "Authorization: Bearer $CRON_SECRET". */
export async function GET(request: Request) {
  try {
    if (!bearerOk(request, env.cronSecret())) throw new HttpError(401, "Unauthorized.");
    const run = await runPipeline("cron");
    return Response.json({ id: run.id, status: run.status, steps: run.steps, error: run.error });
  } catch (e) {
    return errorResponse(e);
  }
}

import { errorResponse, requireApi } from "@/lib/auth";
import { runPipeline } from "@/lib/pipeline/run";

export const maxDuration = 300;

/** The parent's "Run now" button. Call again while status is "partial". */
export async function POST() {
  try {
    await requireApi("parent");
    const run = await runPipeline("manual");
    return Response.json({ id: run.id, status: run.status, steps: run.steps, error: run.error });
  } catch (e) {
    return errorResponse(e);
  }
}

import { errorResponse, requireApi } from "@/lib/auth";
import { curriculumStep } from "@/lib/curriculum/notes";
import { classifyLlmError, friendlyLlmMessage, PIPELINE_STOP, type LlmError } from "@/lib/llm-errors";

export const maxDuration = 300;
/** Leaves room for a request that is still being answered when the time is up. */
const BUDGET_MS = 180_000;

/** The parent's "Summarize now" button on the Curriculum page. Call again while posts are left. */
export async function POST() {
  try {
    await requireApi("parent");
    const started = Date.now();
    let blocked: LlmError | null = null;
    const result = await curriculumStep({
      outOfTime: () => Date.now() - started > BUDGET_MS,
      blockIfFatal(e) {
        const err = classifyLlmError(e);
        if (!PIPELINE_STOP.includes(err.code)) return false;
        blocked = err;
        return true;
      },
    });
    const stopped = blocked as LlmError | null;
    return Response.json({
      written: result.counts.written,
      left: result.counts.left,
      more: result.more,
      problems: [...(stopped ? [friendlyLlmMessage(stopped.code, "parent")] : []), ...result.errors],
    });
  } catch (e) {
    return errorResponse(e);
  }
}

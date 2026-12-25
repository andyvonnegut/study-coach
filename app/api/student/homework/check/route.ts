import { z } from "zod";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { checkAnswer, checkSheet } from "@/lib/coach/check";
import { ANSWER_CHARS } from "@/lib/coach/sheets";
import { classifyLlmError, friendlyLlmMessage } from "@/lib/llm-errors";

export const maxDuration = 120;

const Body = z.union([z.object({ question_id: z.string().uuid(), text: z.string().max(ANSWER_CHARS) }), z.object({ sheet_id: z.string().uuid() })]);

/** What to improve in one answer, or in the whole worksheet, before it goes into the document. Never the answer or the wording. */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "That wasn't understood.");
    try {
      const result = "sheet_id" in parsed.data ? await checkSheet(profile, parsed.data) : await checkAnswer(profile, parsed.data);
      return Response.json(result, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      console.error(e);
      throw new HttpError(503, friendlyLlmMessage(classifyLlmError(e).code, "student"));
    }
  } catch (e) {
    return errorResponse(e);
  }
}

import { z } from "zod";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { ANSWER_CHARS, saveAnswer } from "@/lib/coach/sheets";

const Body = z.object({ question_id: z.string().uuid(), text: z.string().max(ANSWER_CHARS) });

/** The student's draft answer to one worksheet question, saved as they type. */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "That answer is too long to save.");
    const saved = await saveAnswer(profile.id, parsed.data.question_id, parsed.data.text);
    if (!saved) throw new HttpError(404, "That question isn't on a worksheet you can do here.");
    return Response.json({ saved_at: saved.updated_at }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

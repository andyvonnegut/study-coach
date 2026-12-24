import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { classifyLlmError, friendlyLlmMessage } from "@/lib/llm-errors";
import { teachAsk, TeachAsk } from "@/lib/session/teach";

export const maxDuration = 90;

/** A question about the worked example, from the chat inside the "Teach me" pop-up. */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const parsed = TeachAsk.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "That message wasn't understood. Keep it under 600 characters.");
    try {
      return Response.json(await teachAsk(profile, parsed.data), { headers: { "cache-control": "no-store" } });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      console.error(e);
      throw new HttpError(503, friendlyLlmMessage(classifyLlmError(e).code, "student"));
    }
  } catch (e) {
    return errorResponse(e);
  }
}

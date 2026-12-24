import { z } from "zod";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { classifyLlmError, friendlyLlmMessage } from "@/lib/llm-errors";
import { teachExample } from "@/lib/session/teach";

export const maxDuration = 120;

const Input = z.object({ session_id: z.string().uuid() });

/** "Teach me": a step-by-step worked example of a problem like the current one. */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const parsed = Input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "That request wasn't understood.");
    try {
      return Response.json(await teachExample(profile, parsed.data.session_id), { headers: { "cache-control": "no-store" } });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      console.error(e);
      // out of money, over the cap, model unavailable: say so in plain words
      throw new HttpError(503, friendlyLlmMessage(classifyLlmError(e).code, "student"));
    }
  } catch (e) {
    return errorResponse(e);
  }
}

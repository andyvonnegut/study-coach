import { z } from "zod";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { classifyLlmError, friendlyLlmMessage } from "@/lib/llm-errors";
import { teachExample, type TeachEvent } from "@/lib/session/teach";

export const maxDuration = 120;

const Input = z.object({ session_id: z.string().uuid() });

/**
 * "Teach me": a step-by-step worked example of a problem like the current one.
 * Replies as newline-delimited JSON events: each part of the example as soon
 * as it is written and checked, then one "done" event with the stored example.
 * Only teachExample decides what goes on the wire.
 */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const parsed = Input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "That request wasn't understood.");
    const encoder = new TextEncoder();
    let listening = true; // false once he has closed the page: the example is still finished and stored
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (e: TeachEvent) => {
          if (!listening) return;
          try {
            controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
          } catch {
            listening = false;
          }
        };
        try {
          emit({ t: "done", ...(await teachExample(profile, parsed.data.session_id, emit)) });
        } catch (e) {
          if (!(e instanceof HttpError)) console.error(e);
          // out of money, over the cap, model unavailable: say so in plain words
          emit({ t: "error", message: e instanceof HttpError ? e.message : friendlyLlmMessage(classifyLlmError(e).code, "student") });
        } finally {
          try {
            controller.close();
          } catch {
            // already closed by the browser
          }
        }
      },
      cancel() {
        listening = false;
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

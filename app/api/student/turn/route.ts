import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { handleTurn, TurnInput, type TurnEvent } from "@/lib/session/turn";

export const maxDuration = 120;

/**
 * One practice turn (answer, chat message or skip). Replies as newline-
 * delimited JSON events: tutor text as it streams, then one "done" event.
 * Only handleTurn decides what goes on the wire.
 */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const parsed = TurnInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "That request wasn't understood.");
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (e: TurnEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        try {
          await handleTurn(profile, parsed.data, emit);
        } catch (e) {
          const message = e instanceof HttpError ? e.message : "Something went wrong. Try again.";
          if (!(e instanceof HttpError)) console.error(e);
          emit({ t: "error", code: "bad_request", message });
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

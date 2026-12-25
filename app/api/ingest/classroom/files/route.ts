import { z } from "zod";
import { collectorOk, errorResponse, HttpError } from "@/lib/auth";
import { after } from "next/server";
import { confirmUploads } from "@/lib/classroom/files";
import { filesAwaitingReview } from "@/lib/classroom/review";
import { localDate } from "@/lib/dates";
import { runPipeline } from "@/lib/pipeline/run";

export const maxDuration = 300;

const Body = z.object({
  uploaded: z
    .array(z.object({ classwork_id: z.string().uuid(), url: z.string().max(2000), name: z.string().max(500), content_type: z.string().max(200).nullable().optional(), bytes: z.number().int().nonnegative().nullable().optional() }))
    .max(200),
});

/** A collector reports the attachment copies it has just uploaded. */
export async function POST(request: Request) {
  try {
    if (!collectorOk(request)) throw new HttpError(401, "Missing or wrong bearer token.");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Expected { uploaded: [...] }.");
    const result = await confirmUploads(parsed.data.uploaded);
    // Copies that have just arrived are read now, not at the next daily run.
    if (result.stored > 0 && (await filesAwaitingReview(localDate("America/New_York"))) > 0) {
      after(async () => {
        try {
          await runPipeline("manual", { remind: false });
        } catch (e) {
          console.error("pipeline after uploads", e);
        }
      });
    }
    return Response.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}

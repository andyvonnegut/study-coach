import { z } from "zod";
import { collectorOk, errorResponse, HttpError } from "@/lib/auth";
import { confirmUploads } from "@/lib/classroom/files";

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
    return Response.json(await confirmUploads(parsed.data.uploaded));
  } catch (e) {
    return errorResponse(e);
  }
}

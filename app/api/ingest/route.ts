import { bearerOk, errorResponse, HttpError } from "@/lib/auth";
import { env } from "@/lib/env";
import { intake, IntakeError, MAX_INTAKE_CHARS } from "@/lib/ingest/intake";

/**
 * Scriptable front door. Accepts one assignment object, an array of them,
 * {"text": "..."} or a plain-text body. Everything is stored as a raw import
 * and processed by the next pipeline run.
 */
export async function POST(request: Request) {
  try {
    if (!bearerOk(request, env.ingestToken())) throw new HttpError(401, "Missing or wrong bearer token.");
    const raw = await request.text();
    if (!raw.trim()) throw new HttpError(400, "Empty body.");
    if (raw.length > MAX_INTAKE_CHARS) throw new HttpError(413, "Body too large.");
    const forceJson = (request.headers.get("content-type") ?? "").includes("json");
    const results = await intake(raw, { forceJson }).catch((e) => {
      if (e instanceof IntakeError) throw new HttpError(400, e.message);
      throw e;
    });
    return Response.json({
      received: results.length,
      new: results.filter((r) => !r.duplicate).length,
      imports: results.map((r) => ({ id: r.row.id, duplicate: r.duplicate })),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

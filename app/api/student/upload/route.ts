import { randomUUID } from "node:crypto";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { ownSession } from "@/lib/session/service";
import { BUCKET, db } from "@/lib/supabase/admin";

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 4 * 1024 * 1024;

/** Photo of the student's paper. Stored in the private bucket; only the path is returned. */
export async function POST(request: Request) {
  try {
    const profile = await requireApi("student");
    const form = await request.formData();
    const file = form.get("photo");
    const sessionId = String(form.get("session_id") ?? "");
    if (!(file instanceof File)) throw new HttpError(400, "No photo received.");
    const ext = TYPES[file.type];
    if (!ext) throw new HttpError(400, "Please send a JPEG, PNG or WebP photo.");
    if (file.size > MAX_BYTES) throw new HttpError(400, "That photo is too large. Try again a little further away.");
    const session = await ownSession(profile.id, sessionId);
    const path = `student/${profile.id}/${session.id}/${randomUUID()}.${ext}`;
    const { error } = await db().storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type });
    if (error) throw new Error(`upload: ${error.message}`);
    return Response.json({ path });
  } catch (e) {
    return errorResponse(e);
  }
}

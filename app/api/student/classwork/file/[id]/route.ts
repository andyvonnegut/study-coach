import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { BUCKET, db } from "@/lib/supabase/admin";
import type { ClassworkFileRow } from "@/lib/types";

/**
 * Open the stored copy of a classwork attachment from the student's Lessons
 * page. The bucket is private, so the signed-in student is sent to a link that
 * works for one minute. Only copies of items still on the Classwork page open.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireApi("student");
    const { id } = await params;
    const { data: file } = await db().from("classwork_files").select("*").eq("id", id).maybeSingle();
    if (!file) throw new HttpError(404, "No such file.");
    const { data: item } = await db().from("classwork").select("removed_at").eq("id", (file as ClassworkFileRow).classwork_id).maybeSingle();
    if (!item || item.removed_at) throw new HttpError(404, "No such file.");
    const { data, error } = await db().storage.from(BUCKET).createSignedUrl((file as ClassworkFileRow).storage_path, 60);
    if (error || !data) throw new HttpError(404, "The stored copy is missing.");
    return new Response(null, { status: 302, headers: { location: data.signedUrl, "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

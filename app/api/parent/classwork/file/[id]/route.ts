import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { BUCKET, db } from "@/lib/supabase/admin";
import type { ClassworkFileRow } from "@/lib/types";

/**
 * Open the stored copy of a classwork attachment. The bucket is private, so a
 * signed-in parent is sent to a link that works for one minute.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireApi("parent");
    const { id } = await params;
    const { data: file } = await db().from("classwork_files").select("*").eq("id", id).maybeSingle();
    if (!file) throw new HttpError(404, "No such file.");
    const { data, error } = await db().storage.from(BUCKET).createSignedUrl((file as ClassworkFileRow).storage_path, 60);
    if (error || !data) throw new HttpError(404, "The stored copy is missing.");
    return new Response(null, { status: 302, headers: { location: data.signedUrl, "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

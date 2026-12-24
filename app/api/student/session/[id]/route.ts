import { errorResponse, requireApi } from "@/lib/auth";
import { ownSession, sessionView } from "@/lib/session/service";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const profile = await requireApi("student");
    const { id } = await params;
    return Response.json(await sessionView(await ownSession(profile.id, id)), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}

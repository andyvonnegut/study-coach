import { NextResponse, type NextRequest } from "next/server";
import { HttpError, requireApi } from "@/lib/auth";
import { startSession } from "@/lib/session/service";

/** The email button and the home screen both land here: start or resume, then go. */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  try {
    const profile = await requireApi("student");
    const setId = request.nextUrl.searchParams.get("set") ?? "";
    const session = await startSession(profile.id, setId);
    return NextResponse.redirect(new URL(`/practice/${session.id}`, origin));
  } catch (e) {
    const reason = e instanceof HttpError && e.status === 404 ? "unavailable" : "error";
    return NextResponse.redirect(new URL(`/?notice=${reason}`, origin));
  }
}

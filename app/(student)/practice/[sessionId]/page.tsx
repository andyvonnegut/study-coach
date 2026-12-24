import { notFound } from "next/navigation";
import { HttpError, requirePage } from "@/lib/auth";
import { ownSession, sessionView, type SessionView } from "@/lib/session/service";
import { PracticeClient } from "./PracticeClient";

export default async function PracticePage({ params }: { params: Promise<{ sessionId: string }> }) {
  const profile = await requirePage("student");
  const { sessionId } = await params;
  let view: SessionView;
  try {
    view = await sessionView(await ownSession(profile.id, sessionId));
  } catch (e) {
    if (e instanceof HttpError) notFound();
    throw e;
  }
  return <PracticeClient initial={view} />;
}

import { bearerOk, errorResponse, HttpError } from "@/lib/auth";
import { sendCatchUp } from "@/lib/catchup";
import { sendDailyUpdate } from "@/lib/daily";
import { env } from "@/lib/env";

export const maxDuration = 60;

/** The 3 PM schedule calls this with "Authorization: Bearer $CRON_SECRET". Safe to call twice: one email per person per day. */
export async function GET(request: Request) {
  try {
    if (!bearerOk(request, env.cronSecret())) throw new HttpError(401, "Unauthorized.");
    const daily = await sendDailyUpdate();
    // TEMPORARY (lib/catchup.ts): the student's list of older work that is not handed in.
    const catchUp = await sendCatchUp().catch((e) => ({ state: "failed", error: e instanceof Error ? e.message : String(e) }));
    return Response.json({ ...daily, catchUp });
  } catch (e) {
    return errorResponse(e);
  }
}

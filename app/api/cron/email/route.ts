import { bearerOk, errorResponse, HttpError } from "@/lib/auth";
import { sendDailyUpdate } from "@/lib/daily";
import { env } from "@/lib/env";

export const maxDuration = 60;

/** The 3 PM schedule calls this with "Authorization: Bearer $CRON_SECRET". Safe to call twice: one email per person per day. */
export async function GET(request: Request) {
  try {
    if (!bearerOk(request, env.cronSecret())) throw new HttpError(401, "Unauthorized.");
    return Response.json(await sendDailyUpdate());
  } catch (e) {
    return errorResponse(e);
  }
}

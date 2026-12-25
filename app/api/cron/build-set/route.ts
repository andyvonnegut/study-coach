import { after } from "next/server";
import { z } from "zod";
import { bearerOk, errorResponse, HttpError } from "@/lib/auth";
import { env } from "@/lib/env";
import { buildAndContinue } from "@/lib/practice/build";

export const maxDuration = 300;

const Body = z.object({ set: z.string().uuid() });

/**
 * One stage of writing a practice set (read the lessons, write, check). The
 * app calls this itself, with the cron secret, once for each stage: a set takes
 * longer than one call may run. It answers at once and works afterwards. It
 * sits beside the cron routes because those are the paths the sign-in check
 * lets through to do their own bearer check.
 */
export async function POST(request: Request) {
  try {
    if (!bearerOk(request, env.cronSecret())) throw new HttpError(401, "Unauthorized.");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "No set given.");
    after(async () => {
      try {
        await buildAndContinue(parsed.data.set);
      } catch (e) {
        console.error(e);
      }
    });
    return Response.json({ started: true }, { status: 202 });
  } catch (e) {
    return errorResponse(e);
  }
}

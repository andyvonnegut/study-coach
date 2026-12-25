import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { errorResponse, HttpError, requireApi } from "@/lib/auth";
import { buildAndContinue, kickBuild, mayContinue } from "@/lib/practice/build";
import { setState } from "@/lib/practice/library";
import { db, must } from "@/lib/supabase/admin";
import type { QuestionRow, QuestionSetRow } from "@/lib/types";

export const maxDuration = 300;

/**
 * Where a practice set stands, for the page that waits for it. If the set is
 * unfinished and nobody is working on it, this starts the next stage.
 */
export async function GET(request: NextRequest) {
  try {
    await requireApi("student");
    const id = z.string().uuid().safeParse(request.nextUrl.searchParams.get("set"));
    if (!id.success) throw new HttpError(400, "No set given.");
    const set = (await db().from("question_sets").select("*").eq("id", id.data).maybeSingle()).data as QuestionSetRow | null;
    if (!set) throw new HttpError(404, "That practice set isn't there.");
    const questions = must(await db().from("questions").select("id, verification_status").eq("set_id", set.id), "questions") as Pick<QuestionRow, "id" | "verification_status">[];
    if (mayContinue(set)) {
      after(async () => {
        try {
          // in a call of its own when that works, so this one stays short; here when it does not
          if (!(await kickBuild(set.id))) await buildAndContinue(set.id);
        } catch (e) {
          console.error(e);
        }
      });
    }
    return Response.json(
      { state: setState(set), total: questions.length, checked: questions.filter((q) => q.verification_status !== "pending").length, problem: Boolean(set.build?.error) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}

import { after } from "next/server";
import { collectorOk, errorResponse, HttpError } from "@/lib/auth";
import { applySnapshot, recordFailedRun } from "@/lib/classroom/apply";
import { offerUploads } from "@/lib/classroom/files";
import { filesAwaitingReview } from "@/lib/classroom/review";
import { workAwaitingEvaluation } from "@/lib/coach/pick";
import { sheetsAwaiting } from "@/lib/coach/sheets";
import { missingFiles } from "@/lib/ingest/classwork-files";
import { classroomFreshness } from "@/lib/classroom/fresh";
import { FailedRun, Snapshot } from "@/lib/classroom/snapshot";
import { localDate } from "@/lib/dates";
import { runPipeline } from "@/lib/pipeline/run";
import { kickAwaiting, setsAwaiting } from "@/lib/practice/build";
import { z } from "zod";

export const maxDuration = 300;

const TZ = "America/New_York";

/** A collector asks when Classroom was last read, to decide whether it needs to run. */
export async function GET(request: Request) {
  try {
    if (!collectorOk(request)) throw new HttpError(401, "Missing or wrong bearer token.");
    const f = await classroomFreshness();
    return Response.json(
      { last_ok_at: f.lastOk?.received_at ?? null, last_ok_collector: f.lastOk?.collector ?? null, last_failed: f.last && !f.last.ok ? f.last.error : null, files_waiting: (await missingFiles()).length },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * A collector hands in what it read off Google Classroom (lib/classroom/snapshot.ts),
 * or says that it could not read it. The answer lists the attachments that
 * still need a copy, each with an address to upload it to.
 */
export async function POST(request: Request) {
  try {
    if (!collectorOk(request)) throw new HttpError(401, "Missing or wrong bearer token.");
    const body: unknown = await request.json().catch(() => {
      throw new HttpError(400, "Body is not valid JSON.");
    });
    const failed = FailedRun.safeParse(body);
    if (failed.success) {
      await recordFailedRun(failed.data);
      return Response.json({ recorded: "failed" });
    }
    const parsed = Snapshot.safeParse(body);
    if (!parsed.success) throw new HttpError(400, `Not a Classroom snapshot: ${z.prettifyError(parsed.error).slice(0, 400)}`);
    const taken = new Date(parsed.data.taken_at);
    if (Number.isNaN(taken.getTime())) throw new HttpError(400, "taken_at is not a time.");
    const result = await applySnapshot(parsed.data, { day: localDate(TZ, taken) });
    const { offers, waiting } = await offerUploads();
    // New lessons or homework go through the daily steps now rather than at the next 2:30 PM,
    // and so do attachments that are still waiting to be read into the class notes.
    const day = localDate(TZ, taken);
    if (result.created || result.updated || result.newImports > 0 || result.homeworkChanged || (await sheetsAwaiting(day)) > 0 || (await workAwaitingEvaluation(day)) > 0 || (await filesAwaitingReview(day)) > 0 || (await setsAwaiting()) > 0) {
      after(async () => {
        try {
          // Sets made from lessons are written in server calls of their own; the pipeline skips the ones those calls have taken.
          await kickAwaiting();
          await runPipeline("manual", { remind: false });
          // and the sets this run planned for new lessons
          await kickAwaiting();
        } catch (e) {
          console.error("pipeline after snapshot", e);
        }
      });
    }
    return Response.json({ ...result, files_waiting: waiting, wanted: offers });
  } catch (e) {
    return errorResponse(e);
  }
}

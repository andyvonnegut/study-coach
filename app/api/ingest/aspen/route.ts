import { applyGradebook } from "@/lib/aspen/link";
import { bearerOk, HttpError } from "@/lib/auth";
import { aspenRun } from "@/lib/aspen/snapshot";
import { localDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";

// This installation serves one student. Never accept a profile id from a snapshot.
async function student(request: Request) {
  const token = process.env.ASPEN_INGEST_TOKEN?.trim();
  if (!token || token.length < 24 || !bearerOk(request, token)) throw new HttpError(401, "Invalid token.");
  const rows = must(await db().from("profiles").select("id, timezone").eq("role", "student").limit(2)) as { id: string; timezone?: string | null }[];
  if (rows.length !== 1) throw new HttpError(409, "Exactly one student profile is required.");
  return rows[0];
}

function failure(e: unknown) {
  if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
  return Response.json({ error: "Could not access Aspen records." }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const { id } = await student(request);
    const book = must<{ taken_at: string } | null>(await db().from("aspen_gradebooks").select("taken_at").eq("student_id", id).maybeSingle());
    return Response.json({ last_ok_at: book?.taken_at ?? null }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  try {
    const { id, timezone } = await student(request);
    const parsed = aspenRun.safeParse(await request.json().catch(() => null));
    if (!parsed.success || Date.parse(parsed.data.taken_at) > Date.now() + 300_000) {
      throw new HttpError(400, "Invalid Aspen snapshot.");
    }
    const run = parsed.data;
    must(await db().rpc("record_aspen_run", {
      p_student: id, p_taken: run.taken_at,
      p_items: "items" in run ? run.items : null,
      p_failure: "failure" in run ? run.failure : null,
    }));
    if ("failure" in run) return Response.json({ recorded: "failure" });
    // The gradebook comes first when deciding what is done: bring homework in line with this reading.
    // The reading itself is on record by now, so a failure here is reported without turning the reading away.
    const homework = await applyGradebook(id, localDate(timezone || "America/New_York")).catch((e) => {
      console.error("Gradebook reading recorded, homework not updated:", e instanceof Error ? e.message : e);
      return null;
    });
    return Response.json({ recorded: "snapshot", homework });
  } catch (e) {
    return failure(e);
  }
}

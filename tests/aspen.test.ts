import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import { GET, POST } from "@/app/api/ingest/aspen/route";
import { portalDate } from "@/collectors/aspen/read";
import { planGradebook } from "@/lib/aspen/link";
import { resolveStatus, scoreKind, scoreLabel } from "@/lib/aspen/score";

const token = "synthetic-ingest-token-123456";
let fake: FakeDb;
const rpc = vi.fn(async () => ({ data: null, error: null }));
vi.mock("@/lib/supabase/admin", () => ({ db: () => Object.assign(fake, { rpc }), must: mustImpl }));
const taken_at = "2025-02-11T13:00:00.000Z";
const items = [{ course: "English", title: "Story", assigned: null, due: "2025-02-10", score: "A" }];
const request = (body?: unknown, key = token) => new Request("https://example.com/api/ingest/aspen", {
  method: body ? "POST" : "GET", headers: { authorization: "Bearer " + key }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.stubEnv("ASPEN_INGEST_TOKEN", token);
  rpc.mockClear();
  fake = new FakeDb();
  fake.seed("profiles", [{ id: "s", role: "student" }]);
});
afterEach(() => vi.unstubAllEnvs());

describe("Aspen ingestion", () => {
  it("accepts a dedicated token and reports only the last good sync time", async () => {
    fake.seed("aspen_gradebooks", [{ student_id: "s", taken_at, items }]);
    expect((await GET(request(undefined, "wrong"))).status).toBe(401);
    expect((await POST(request({ items, taken_at }, "wrong"))).status).toBe(401);
    expect(await (await GET(request())).json()).toEqual({ last_ok_at: taken_at });
    expect((await POST(request({ items, taken_at }))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("record_aspen_run", { p_student: "s", p_items: items, p_taken: taken_at, p_failure: null });
  });

  it("rejects partial data, untrusted student ids and ambiguous profiles", async () => {
    for (const body of [{ items: [], taken_at }, { items, taken_at, student_id: "other" }, { items: [{}], taken_at }]) {
      expect((await POST(request(body))).status).toBe(400);
    }
    fake.seed("profiles", [{ id: "another", role: "student" }]);
    expect((await POST(request({ items, taken_at }))).status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("records expired sessions without sending a replacement gradebook", async () => {
    expect((await POST(request({ failure: "signed_out", taken_at }))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("record_aspen_run", { p_student: "s", p_items: null, p_taken: taken_at, p_failure: "signed_out" });
  });

  it("reads Aspen dates without guessing malformed dates", () => {
    expect(portalDate("2/5/25")).toBe("2025-02-05");
    expect(portalDate("02/05/2025")).toBe("2025-02-05");
    expect(portalDate("")).toBeNull();
    expect(() => portalDate("02/30/25")).toThrow();
  });
});

describe("the gradebook's wording", () => {
  it("tells a mark from missing, exempt and not marked yet", () => {
    expect(["18/20 · 90%", "9/10 · 90% (1 Dropped)", "M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)", "M (Calculates as 0) 0.0 / 2.0 (0.0)", "EX (Exempt)", "Ab (Exempt)", "Ungraded", null, "see teacher"].map(scoreKind))
      .toEqual(["graded", "graded", "missing", "missing", "exempt", "exempt", "none", "none", "none"]);
    expect(scoreLabel("M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)")).toBe("Missing, 0/20");
    expect(scoreLabel("EX (Exempt)")).toBe("Exempt");
    expect(scoreLabel("Ungraded")).toBeNull();
  });

  it("comes first, and otherwise leaves the status to Classroom", () => {
    expect(resolveStatus("missing", "14/14 · 100%")).toBe("graded");
    expect(resolveStatus("assigned", "EX (Exempt)")).toBe("graded");
    expect(resolveStatus("submitted", "M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)")).toBe("submitted");
    expect(resolveStatus("missing", "M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)")).toBe("missing");
    expect(resolveStatus("assigned", "Ungraded")).toBe("assigned");
  });
});

describe("homework follows the gradebook", () => {
  const classes = [{ id: "e", name: "English", aliases: ["ELA 8"] }];
  const row = (id: string, over = {}) => ({ id, class_id: "e", title: id, due_date: "2025-02-10", status: "missing" as const, classroom_status: "Missing", classwork_id: null, gradebook: null, ...over });
  const entry = (title: string, score: string | null, over = {}) => ({ course: "ELA 8", title, due: "2025-02-10", assigned: null, score, ...over });

  it("refreshes linked rows, links the one exact match and leaves a repeated title alone", () => {
    const linked = row("Essay", { gradebook: { course: "ELA 8", title: "Unit essay (final)", due: "2025-02-07", score: null, taken_at: "2025-02-01T00:00:00Z" } });
    const plan = planGradebook({
      book: { taken_at, items: [entry("Unit essay (final)", "45/50 · 90%", { due: "2025-02-07" }), entry("Story", "8/10 · 80%"), entry("Journal", "5/5 · 100%"), entry("Journal", "4/5 · 80%")] },
      classes,
      assignments: [linked, row("story"), row("Journal"), row("Poem")],
      classroom: new Map(),
    });
    expect(plan.map((c) => [c.id, c.status, c.gradebook?.score, c.statusChanged])).toEqual([
      ["Essay", "graded", "45/50 · 90%", true],
      ["story", "graded", "8/10 · 80%", true],
    ]);
  });

  it("reopens nothing Classroom shows handed in, and goes back to Classroom when a mark is withdrawn", () => {
    const gradebook = { course: "ELA 8", title: "Story", due: "2025-02-10", score: "8/10 · 80%", taken_at: "2025-02-01T00:00:00Z" };
    const plan = (score: string | null, said: string) => planGradebook({
      book: { taken_at, items: [entry("Story", score)] }, classes, classroom: new Map([["w", said]]),
      assignments: [row("a", { status: "graded", classwork_id: "w", gradebook })],
    }).map((c) => c.status);
    expect(plan("M (Calculates as 0 Missing) 0.0 / 10.0 (0.0)", "Turned in")).toEqual(["submitted"]);
    expect(plan("Ungraded", "Missing")).toEqual(["missing"]);
    expect(plan("8/10 · 80%", "Missing")).toEqual([]); // nothing new: nothing written
    // an entry the reading no longer lists is a term not read, not a mark taken back
    expect(planGradebook({ book: { taken_at, items: [] }, classes, classroom: new Map([["w", "Missing"]]), assignments: [row("a", { status: "graded", classwork_id: "w", gradebook })] })).toEqual([]);
  });

  it("settles homework as soon as a reading comes in", async () => {
    const story = [{ course: "English", title: "Story", assigned: null, due: "2025-02-10", score: "8/10 · 80%" }];
    fake.seed("aspen_gradebooks", [{ student_id: "s", taken_at, items: story }]);
    fake.seed("classes", [{ id: "e", name: "English" }]);
    fake.seed("assignments", [{ id: "a", class_id: "e", title: "story", due_date: "2025-02-10", status: "missing", classroom_status: "Missing" }]);
    expect(await (await POST(request({ items: story, taken_at }))).json()).toEqual({ recorded: "snapshot", homework: { linked: 1, changed: 1 } });
    expect(fake.rows("assignments")[0]).toMatchObject({ status: "graded", gradebook: { title: "Story", score: "8/10 · 80%" } });
    expect(fake.rows("homework_changes")).toMatchObject([{ assignment_id: "a", kind: "status", from_value: "Missing", to_value: "Graded in the gradebook" }]);
    // the same reading again changes nothing
    expect((await (await POST(request({ items: story, taken_at }))).json()).homework).toEqual({ linked: 0, changed: 0 });
  });
});

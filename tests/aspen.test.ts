import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import { GET, POST } from "@/app/api/ingest/aspen/route";
import { portalDate } from "@/collectors/aspen/read";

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

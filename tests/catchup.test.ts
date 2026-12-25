import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));

import { catchUpList, sendCatchUp } from "@/lib/catchup";

/** Made-up coursework throughout. */
const NOW = new Date("2026-12-28T20:00:00Z");
const CLASS = "00000000-0000-4000-8000-000000000001";

let n = 0;
const work = (over: Record<string, unknown>) => ({ class_id: CLASS, external_id: `70000000${++n}`, kind: "assignment", title: "Item", due_date: "2026-12-01", classroom_status: "Missing", removed_at: null, submitted: [], materials: [], source_url: "https://classroom.google.com/c/AAA/a/BBB/details", ...over });

beforeEach(async () => {
  fake = new FakeDb();
  vi.stubEnv("ALLOWED_EMAILS", "parent@example.com:parent,kid@example.com:student");
  await fake.from("classes").insert({ id: CLASS, name: "Science 8", active: true });
  await fake.from("classroom_runs").insert({ collector: "apps_script", ok: true, received_at: "2026-12-28T19:30:00Z" });
});

describe("the catch-up list", () => {
  it("is what Classroom shows as not handed in, due on or before the cut-off", async () => {
    await fake.from("classwork").insert([
      work({ title: "Lab report", due_date: "2026-11-12", submitted: [{ title: "Lab report", kind: "Google Docs", url: "https://docs.google.com/document/d/X/edit" }] }),
      work({ title: "Reading questions", due_date: "2026-12-10" }),
      work({ title: "Handed in", classroom_status: "Turned in late" }),
      work({ title: "Marked", classroom_status: "Graded" }),
      work({ title: "After the cut-off", due_date: "2026-12-11" }),
      work({ title: "No date", due_date: null }),
      work({ title: "Taken down", removed_at: "2026-12-20T00:00:00Z" }),
      work({ title: "Slides", kind: "material" }),
    ]);
    const list = await catchUpList();
    expect(list.map((i) => i.title)).toEqual(["Lab report", "Reading questions"]);
    expect(list[0]).toMatchObject({ className: "Science 8", hasWork: true, url: "https://classroom.google.com/c/AAA/a/BBB/details" });
  });

  it("keeps an item a parent ticked as done, and drops one marked Not needed", async () => {
    await fake.from("classwork").insert([work({ id: "00000000-0000-4000-8000-0000000000a1", title: "Ticked by a parent" }), work({ id: "00000000-0000-4000-8000-0000000000a2", title: "No longer accepted" })]);
    await fake.from("assignments").insert([
      { class_id: CLASS, dedupe_key: "k1", title: "Ticked by a parent", classwork_id: "00000000-0000-4000-8000-0000000000a1", parent_mark: "done" },
      { class_id: CLASS, dedupe_key: "k2", title: "No longer accepted", classwork_id: "00000000-0000-4000-8000-0000000000a2", parent_mark: "not_needed" },
    ]);
    expect((await catchUpList()).map((i) => i.title)).toEqual(["Ticked by a parent"]);
  });
});

describe("the catch-up email", () => {
  const log = () => fake.rows<{ kind: string; recipient: string }>("reminders_log").map((r) => [r.kind, r.recipient]);

  it("goes to the student only, once a day, while anything is left", async () => {
    await fake.from("classwork").insert(work({ title: "Lab report" }));
    const first = await sendCatchUp(NOW);
    expect(first).toMatchObject({ state: "sent", left: 1 });
    expect((await sendCatchUp(NOW)).results).toEqual(["already_sent"]);
    await fake.from("classroom_runs").insert({ collector: "apps_script", ok: true, received_at: "2026-12-29T19:30:00Z" });
    expect((await sendCatchUp(new Date("2026-12-29T20:00:00Z"))).results).toHaveLength(1);
    expect(log()).toEqual([["catch_up", "kid@example.com"], ["catch_up", "kid@example.com"]]);
  });

  it("says nothing when Classroom has not been read today", async () => {
    await fake.from("classwork").insert(work({ title: "Lab report" }));
    fake.rows<{ received_at: string }>("classroom_runs")[0].received_at = "2026-12-26T19:30:00Z";
    expect(await sendCatchUp(NOW)).toMatchObject({ state: "stale", results: [] });
    expect(log()).toEqual([]);
  });

  it("tells parents once when the list is empty, and then stays quiet", async () => {
    await fake.from("classwork").insert(work({ title: "Lab report", classroom_status: "Turned in late" }));
    expect(await sendCatchUp(NOW)).toMatchObject({ state: "finished", left: 0 });
    await fake.from("classroom_runs").insert({ collector: "apps_script", ok: true, received_at: "2026-12-29T19:30:00Z" });
    expect((await sendCatchUp(new Date("2026-12-29T20:00:00Z"))).results).toEqual(["already_sent"]);
    expect(log()).toEqual([["catch_up_done", "parent@example.com"]]);
  });
});

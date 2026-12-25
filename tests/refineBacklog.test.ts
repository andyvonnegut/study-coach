import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));
const callStructured = vi.fn();
vi.mock("@/lib/llm", () => ({ callStructured: (...a: unknown[]) => callStructured(...a), modelFor: () => "mock" }));
vi.mock("@/lib/mastery", () => ({ classPerformance: async () => ({ attemptsSince: 0, text: "" }) }));

/** A pile of files handed out a batch at a time, as lib/classroom/review.ts does from the database. */
let pile = 0;
const BATCH = 12;
vi.mock("@/lib/classroom/review", () => ({
  filesToReview: async () => ({ send: Array.from({ length: Math.min(BATCH, pile) }, (_, i) => ({ file: { id: `f${i}` }, item: { id: "i", title: "Notes" } })), waiting: Math.max(0, pile - BATCH) }),
  attachmentBlocks: async (files: unknown[]) => ({ blocks: files.map(() => ({ type: "text", text: "file" })), sent: files, unreadable: [] }),
  describeFiles: (files: unknown[]) => files.map(() => "a file"),
  markReviewed: async (files: unknown[]) => {
    pile -= files.length;
  },
}));

import { refineStep } from "@/lib/pipeline/steps/refine";
import type { StepContext } from "@/lib/pipeline/types";

const ctx = (over: Partial<StepContext> = {}): StepContext => ({ today: "2027-01-13", timezone: "America/New_York", studentId: null, gradeLevel: 8, outOfTime: () => false, blocked: null, blockIfFatal: () => false, ...over });

beforeEach(async () => {
  fake = new FakeDb();
  callStructured.mockReset();
  let n = 0;
  callStructured.mockImplementation(async () => ({ changed: true, doc: { summary: `version ${++n}` }, unsure: [], change_note: "read the attachments" }));
  await fake.from("classes").insert({ name: "Algebra 1", active: true, pinned_facts: [] });
});

describe("attachments waiting to be read into the class notes", () => {
  it("are read a batch at a time within one run until none are left", async () => {
    pile = 30;
    const r = await refineStep(ctx());
    expect(callStructured).toHaveBeenCalledTimes(3);
    expect(pile).toBe(0);
    expect(r.more).toBe(false);
    expect(fake.rows("class_context")).toHaveLength(3);
  });

  it("stop when the run is out of time, and the run says there is more", async () => {
    pile = 30;
    let calls = 0;
    callStructured.mockImplementation(async () => ({ changed: true, doc: { summary: `v${++calls}` }, unsure: [], change_note: "" }));
    const r = await refineStep(ctx({ outOfTime: () => calls >= 1 }));
    expect(callStructured).toHaveBeenCalledTimes(1);
    expect(pile).toBe(18);
    expect(r.more).toBe(true);
  });
});

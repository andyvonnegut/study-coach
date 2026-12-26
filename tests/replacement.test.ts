import { beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import type { QuestionSetRow, SessionRow } from "@/lib/types";

let fake: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl, BUCKET: "uploads" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ role: "parent" }), DEFAULT_PREFS: {}, HttpError: Error }));

import { regenerateSet, retireSet } from "@/app/parent/actions";
import { byLesson, library } from "@/lib/practice/library";
import { queueReplacement } from "@/lib/practice/replacement";
import { recommendedSets } from "@/lib/session/recommend";
import { startSession } from "@/lib/session/service";

const id = "00000000-0000-4000-8000-000000000001";
const sets = () => fake.rows<QuestionSetRow>("question_sets");
const sessions = () => fake.rows<SessionRow>("sessions");
const recommended = async () => (await recommendedSets("kid")).map((x) => x.set.id);

beforeEach(() => {
  fake = new FakeDb();
  fake.seed("question_sets", [{ id, title: "Decimals", plan_key: "assignment:a", status: "ready", kind: "assignment", assignment_id: "a" }]);
  fake.seed("sessions", [{ id: "session", set_id: id, student_id: "kid", current_question_id: "q", queue: ["next"] }]);
});

it("requires parent confirmation, and preserves explicit retirement", async () => {
  const form = new FormData();
  form.set("id", id);
  expect(await regenerateSet(null, form)).toMatchObject({ ok: false });
  expect(sets()).toHaveLength(1);
  await retireSet(form);
  expect(sets()[0].status).toBe("retired");
  expect(sessions()[0].state).toBe("abandoned");
});

it("publishes one draft for concurrent requests and leaves practice untouched during failure and retry", async () => {
  const original = sets()[0];
  const [a, b] = await Promise.all([queueReplacement(original, "harder"), queueReplacement(original, "harder")]);
  expect(a.id).toBe(b.id);
  expect(sets()).toHaveLength(2);
  expect(a).toMatchObject({ status: "draft", assignment_id: "a", regenerate_note: "harder" });
  expect(original).toMatchObject({ status: "ready", plan_key: "assignment:a" });
  expect(await recommended()).toEqual([id]);
  sets()[1].status = "retired";
  const retry = await queueReplacement(original, "more examples");
  expect(retry.id).not.toBe(a.id);
  expect(await recommended()).toEqual([id]);
  expect(await startSession("kid", id)).toMatchObject({ id: "session", state: "active", current_question_id: "q", queue: ["next"] });
});

it("keeps the active version through several replacements and offers a switch only to checked work", async () => {
  await queueReplacement(sets()[0], "");
  sets()[1].status = "ready";
  const newest = await queueReplacement(sets()[1], "");
  sets()[2].status = "verified";
  expect(await recommended()).toEqual([id]);
  expect((await library("kid")).map((e) => e.set.id)).not.toContain(newest.id);
  sets()[2].status = "ready";
  expect((await library("kid")).map((e) => e.set.id).sort()).toEqual([id, newest.id].sort());
  expect(await recommended()).toEqual([id]);
  fake.seed("questions", [{ id: "q3", set_id: newest.id, verification_status: "verified" }]);
  await startSession("kid", newest.id);
  expect(await recommended()).toEqual([newest.id]);
  expect(sessions()[0].queue).toEqual(["next"]);
  sessions()[0].state = "finished";
  expect((await startSession("kid", id)).set_id).toBe(newest.id);
  expect(sessions()).toHaveLength(2);
});

it("copies lesson links, resets build state and keeps the old lesson available during writing", async () => {
  const source = sets()[0];
  source.kind = "lesson";
  source.build = { size: 10, parts: 1, est_usd: 0.8, attempts: 2, written: true };
  await expect(queueReplacement(source, "")).rejects.toThrow("Missing lesson");
  expect(sets()).toHaveLength(1);
  fake.seed("classwork", [{ id: "lesson", title: "Decimals" }]);
  fake.seed("question_set_lessons", [{ set_id: id, classwork_id: "lesson" }]);
  const fresh = await queueReplacement(source, "");
  expect(fresh.build).toEqual({ size: 10, parts: 1, est_usd: 0.8 });
  expect(fake.rows("question_set_lessons")[1]).toMatchObject({ set_id: fresh.id, classwork_id: "lesson" });
  expect(byLesson(await library("kid")).get("lesson")?.set.id).toBe(id);
});

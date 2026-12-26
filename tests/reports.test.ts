import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));

import { buildWeeklyReport, weekStart } from "@/lib/reports";

const at = (d: string, t = "20:00:00") => `${d}T${t}Z`; // 3 PM Eastern
const base = { session_id: "s1", student_id: "stu" };

beforeEach(async () => {
  fake = new FakeDb();
  await fake.from("question_sets").insert({ id: "set1", class_id: "c1", title: "Unit practice" });
  await fake.from("question_sets").insert({ id: "set2", class_id: "c2", title: "Other class" });
  await fake.from("skills").insert({ id: "sk1", class_id: "c1", name: "Two-step inequalities" });
  for (const id of ["q1", "q2", "q3"]) await fake.from("questions").insert({ id, set_id: "set1", skill_id: "sk1", type: "expression", prompt: `Prompt ${id}`, options: null, figure: null, draw_base: null, difficulty: 2 });
  await fake.from("questions").insert({ id: "qx", set_id: "set2", skill_id: null, type: "numeric", prompt: "Other", options: null, figure: null, draw_base: null, difficulty: 1 });
  await fake.from("sessions").insert({ id: "s1", student_id: "stu", set_id: "set1", progress: { q1: { tries: 2, hint_level: 1, outcome: "correct" }, q2: { tries: 0, hint_level: 2, outcome: "skipped", teach: {} }, q3: { tries: 1, hint_level: 0, outcome: "correct" } } });
  await fake.from("sessions").insert({ id: "s2", student_id: "stu", set_id: "set2", progress: {} });
  // q1: wrong then right, with scratch and a tutor chat
  await fake.from("attempts").insert({ ...base, question_id: "q1", response_text: "x > 3", verdict: "incorrect", scratch: "-2x > 6", created_at: at("2027-01-05") });
  await fake.from("attempts").insert({ ...base, question_id: "q1", response_text: "x < -3", verdict: "correct", scratch: null, created_at: at("2027-01-05", "20:05:00") });
  await fake.from("messages").insert({ ...base, question_id: "q1", role: "student", content: "x > 3", channel: "tutor", created_at: at("2027-01-05") });
  await fake.from("messages").insert({ ...base, question_id: "q1", role: "tutor", content: "What happens to the sign?", channel: "tutor", created_at: at("2027-01-05", "20:00:05") });
  // q2: taught, asked about the example, then skipped
  await fake.from("question_work").insert({ ...base, question_id: "q2", taught: true, teach_example: { problem: "Solve $3x > 9$", steps: [{ ask: "a", work: "w", why: "y" }], takeaway: "t" }, taught_at: at("2027-01-06"), created_at: at("2027-01-06") });
  await fake.from("messages").insert({ ...base, question_id: "q2", role: "student", content: "why divide?", channel: "teach", created_at: at("2027-01-06", "20:01:00") });
  await fake.from("messages").insert({ ...base, question_id: "q2", role: "tutor", content: "To get x alone.", channel: "teach", created_at: at("2027-01-06", "20:01:05") });
  // q3: first try, the week after (must not appear); and another class's work
  await fake.from("attempts").insert({ ...base, question_id: "q3", response_text: "x < 1", verdict: "correct", scratch: null, created_at: at("2027-01-12") });
  await fake.from("attempts").insert({ session_id: "s2", student_id: "stu", question_id: "qx", response_text: "4", verdict: "correct", scratch: null, created_at: at("2027-01-05") });
});

describe("weekly teacher report", () => {
  it("starts weeks on Monday", () => {
    expect(weekStart("2027-01-07")).toBe("2027-01-04");
    expect(weekStart("2027-01-10")).toBe("2027-01-04"); // Sunday belongs to the week that began Monday
    expect(weekStart("2027-01-04")).toBe("2027-01-04");
  });

  it("lists each problem worked on that week for that class, with tries, help and the appendix material", async () => {
    const r = await buildWeeklyReport({ classId: "c1", studentId: "stu", from: "2027-01-06", tz: "America/New_York" });
    expect([r.from, r.to]).toEqual(["2027-01-04", "2027-01-10"]);
    expect(r.items.map((i) => i.question.id)).toEqual(["q1", "q2"]);

    const [one, two] = r.items;
    expect(one).toMatchObject({ number: 1, anchor: "problem-1", result: "solved", tries: 2, hint_level: 1, taught: false, skill: "Two-step inequalities", set_title: "Unit practice" });
    expect(one.attempts.map((a) => a.scratch)).toEqual(["-2x > 6", null]);
    expect(one.tutor_chat.map((m) => m.role)).toEqual(["student", "tutor"]);
    expect(one.teach_example).toBeNull();

    expect(two).toMatchObject({ result: "skipped", tries: 0, taught: true });
    expect(two.teach_example?.problem).toContain("3x > 9");
    expect(two.teach_chat.map((m) => m.content)).toEqual(["why divide?", "To get x alone."]);
    expect(two.tutor_chat).toEqual([]);

    expect(r.totals).toEqual({ worked: 2, solved: 1, first_try: 0, taught: 1 });
  });

  it("never includes answer keys or solutions", async () => {
    await fake.from("question_secrets").insert({ question_id: "q1", answer_key: { kind: "expression", expr: "SECRET_KEY" }, solution: "SECRET_SOLUTION", hints: [], accepted_forms: [], common_wrong: [] });
    const r = await buildWeeklyReport({ classId: "c1", studentId: "stu", from: "2027-01-04", tz: "America/New_York" });
    expect(JSON.stringify(r)).not.toMatch(/SECRET_/);
  });

  it("is empty for a week with no work", async () => {
    const r = await buildWeeklyReport({ classId: "c1", studentId: "stu", from: "2026-12-01", tz: "America/New_York" });
    expect(r.items).toEqual([]);
    expect(r.totals.worked).toBe(0);
  });
});

it("keeps a later solution and lesson out of the earlier week's evidence", async () => {
  await fake.from("attempts").insert({ ...base, question_id: "q3", response_text: "x > 1", verdict: "incorrect", hints_used: 0, created_at: at("2027-01-09") });
  await fake.from("question_work").insert({ ...base, question_id: "q3", taught: true, teach_example: { problem: "Next week" }, taught_at: at("2027-01-12"), created_at: at("2027-01-09") });
  const r = await buildWeeklyReport({ classId: "c1", studentId: "stu", from: "2027-01-04", tz: "America/New_York" });
  expect(r.items[2]).toMatchObject({ result: "not_solved", taught: false, teach_example: null });
  expect(r.totals.solved).toBe(1);
});

it("does not call a resumed problem a first-try success", async () => {
  await fake.from("sessions").update({ progress: { q3: { tries: 2, hint_level: 0, outcome: "correct" } } }).eq("id", "s1");
  const r = await buildWeeklyReport({ classId: "c1", studentId: "stu", from: "2027-01-12", tz: "America/New_York" });
  expect(r.items[0].tries).toBe(2);
  expect(r.totals).toMatchObject({ solved: 1, first_try: 0 });
});

import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import type { Profile } from "@/lib/types";

let fake: FakeDb;
type Message = { kind: string; to: string; subject: string; body: ReactElement };
const sent: Message[] = [];
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/email", () => ({ sendOnce: async (m: Message) => { sent.push(m); return "sent"; } }));
vi.mock("@/lib/llm", () => ({ getLlmStatus: async () => null }));
vi.mock("@/lib/auth", () => ({ DEFAULT_PREFS: { parent: { enabled: true }, student: { enabled: true } }, requirePage: async () => ({ role: "parent" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { buildDailyUpdate, parentDailyMessage, sendDailyUpdate } from "@/lib/daily";
import { remindStep } from "@/lib/pipeline/steps/remind";
import { saveProfile } from "@/app/parent/actions";

const now = new Date("2027-01-06T02:00:00Z");
const today = "2027-01-05";
const parent = "parent@example.org";
const kid = "kid@example.org";
const parentId = "00000000-0000-4000-8000-000000000001";
const getParent = () => fake.rows<Profile>("profiles")[0];

beforeEach(() => {
  fake = new FakeDb();
  sent.length = 0;
  vi.stubEnv("ALLOWED_EMAILS", `${kid}:student,${parent}:parent`);
  vi.stubEnv("APP_URL", "https://study.example.org");
  fake.seed("profiles", [
    { id: parentId, role: "parent", email: parent, timezone: "Asia/Tokyo" },
    { id: "k", role: "student", email: kid, display_name: "Sam", timezone: "America/Los_Angeles" },
  ]);
  fake.seed("classes", [{ id: "c", name: "Science", active: false }]);
});

it("uses the same parent message for previews, scheduled delivery and test copies with student-local deadlines", async () => {
  fake.seed("assignments", [
    { id: "old", due_date: "2026-11-20" }, { id: "late", due_date: "2027-01-04" },
    { id: "check", due_date: "2027-01-08", student_done_at: today },
    { id: "quiz", due_date: today, classwork_id: "cw" }, { id: "map", due_date: "2027-01-06" },
    { id: "done", due_date: today, status: "submitted" },
  ].map((a) => ({ ...a, title: a.id, class_id: "c", dedupe_key: a.id })));
  fake.seed("classroom_runs", [{ ok: true, received_at: "2027-01-03T20:00:00Z" }]);
  fake.seed("classwork", [{ id: "cw", external_id: "quiz", class_id: "c", title: "Quiz", due_date: today, due_time: "16:30" }, { id: "notes", external_id: "notes", class_id: "c", title: "Notes" }]);
  const created_at = "2027-01-05T23:00:00Z";
  fake.seed("classwork_changes", [{ class_id: "c", classwork_id: "notes", kind: "new", created_at }]);
  fake.seed("work_feedback", [{ classwork_id: "cw", state: "complete", created_at, feedback: { summary: "Review", strengths: [], improve: [], unanswered: [] } }]);
  fake.seed("classes", [{ id: "active", name: "Geography" }]);
  fake.seed("question_sets", [{ id: "next", class_id: "active", kind: "lesson", title: "Tides", status: "ready" }]);
  fake.seed("sessions", [{ student_id: "k", state: "finished", finished_at: created_at, summary: { text: "Explained the moon’s orbit." } }]);
  const preview = parentDailyMessage(await buildDailyUpdate({ now }));
  await sendDailyUpdate({ now });
  await sendDailyUpdate({ now, onlyTo: parent });
  const parents = sent.filter((s) => s.to === parent);
  expect(parents).toHaveLength(2);
  const html = renderToStaticMarkup(preview.body);
  for (const m of parents) {
    expect(m.subject).toBe(preview.subject);
    expect(renderToStaticMarkup(m.body)).toBe(html);
  }
  expect(preview.subject).toContain("2 missing or overdue, 1 due today, 1 due tomorrow");
  expect(html).toContain("may be out of date");
  expect(html).not.toContain("says done");
  expect(html).not.toContain("To confirm");
  expect(html).toContain("today at 4:30 PM");
  expect(html).toContain("Explained the moon’s orbit.");
  for (const path of ["homework/old", "homework/late", "homework/check", "homework/quiz#feedback", "homework/map", "sets/next", "progress"]) {
    expect(html).toContain(`/parent/${path}`);
  }
  expect(html).not.toContain("/homework/done");
  expect(html).not.toMatch(/href="https:\/\/study.example.org\/(?!parent)/);
  const student = renderToStaticMarkup(sent.find((s) => s.to === kid)!.body);
  expect(student).not.toContain("/parent");
  expect(student).toContain("/homework#task-quiz");
  expect(student).toContain("Start here · quiz");
});

it.each([
  [{ enabled: false }, []],
  [{ enabled: true }, ["daily_update", "parent_digest"]],
  [{ enabled: false, daily_enabled: true }, ["daily_update"]],
  [{ enabled: false, weekly_enabled: true }, ["parent_digest"]],
  [{ enabled: true, weekly_enabled: false, daily_enabled: false, alerts: true }, ["parent_alert"]],
] as const)("honors independent switches and combined legacy preferences %j", async (prefs, expected) => {
  getParent().reminder_prefs = { alerts: false, digest_day: 2, ...prefs };
  fake.seed("imports", [{ status: "failed", created_at: now.toISOString() }]);
  await sendDailyUpdate({ now });
  const result = await remindStep({ today, timezone: "America/Los_Angeles", studentId: "k", gradeLevel: null, blocked: null, outOfTime: () => false, blockIfFatal: () => false });
  expect(result.errors).toEqual([]);
  expect(sent.filter((m) => m.to === parent).map((m) => m.kind)).toEqual(expected);
  await sendDailyUpdate({ now, onlyTo: parent });
  expect(sent.at(-1)).toMatchObject({ kind: "daily_update", to: parent });
});

it("saves parent switches independently without requiring a digest time", async () => {
  const form = new FormData();
  form.set("id", parentId);
  form.set("digest_day", "4");
  form.set("weekly_enabled", "on");
  expect(await saveProfile(null, form)).toMatchObject({ ok: true });
  expect(getParent().reminder_prefs).toMatchObject({ daily_enabled: false, weekly_enabled: true, digest_day: 4, alerts: false });
});

it("preserves a student's saved preferences when a parent changes grade and daily delivery", async () => {
  const student = fake.rows<Profile>("profiles")[1];
  student.id = "00000000-0000-4000-8000-000000000002";
  student.reminder_prefs = { enabled: true, days: [1, 3], time: "15:45" };
  const form = new FormData();
  form.set("id", student.id);
  form.set("grade_level", "8");
  expect(await saveProfile(null, form)).toMatchObject({ ok: true });
  expect(fake.rows<Profile>("profiles")[1]).toMatchObject({
    grade_level: 8, reminder_prefs: { enabled: false, days: [1, 3], time: "15:45" },
  });
});

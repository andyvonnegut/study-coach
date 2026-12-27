import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake: FakeDb;
const messages: ReactElement[] = [];
vi.mock("@/lib/email", () => ({ sendOnce: async ({ body }: { body: ReactElement }) => { messages.push(body); return "sent"; } }));
vi.mock("@/lib/env", () => ({ env: { appUrl: () => "https://example.org", allowedEmails: () => [["parent@example.org", "parent"]] } }));
vi.mock("@/lib/llm", () => ({ getLlmStatus: async () => null }));
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ timezone: "Asia/Tokyo" }), DEFAULT_PREFS: {} }));

import { remindStep } from "@/lib/pipeline/steps/remind";
import Progress from "@/app/parent/progress/page";
import { ParentDigest } from "@/emails/ParentDigest";
import { parentProgress } from "@/lib/parent-progress";

const student = { id: "kid", timezone: "America/Los_Angeles" };
const today = "2027-01-05";
const first = { outcome: "correct", tries: 1, hint_level: 0, first_try_correct: true };
const hint = { ...first, hint_level: 1, first_try_correct: false };
const retry = { ...first, tries: 2, first_try_correct: false };
const skipped = { outcome: "skipped", tries: 0, first_try_correct: false };

function finish(id: string, finished_at: string, progress: object) {
  fake.seed("sessions", [{ id, student_id: student.id, set_id: "set", finished_at, progress, state: "finished", summary: { text: "Worked on maps." } }]);
}

beforeEach(() => {
  fake = new FakeDb();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-06T03:00:00Z"));
  fake.seed("profiles", [{ ...student, role: "student" }]);
  fake.seed("classes", [{ id: "c", name: "Geography" }]);
  fake.seed("skills", [{ id: "skill", class_id: "c", name: "Scale" }]);
  fake.seed("question_sets", [{ id: "set", title: "Map skills", plan_key: "map" }, { id: "next", class_id: "c", kind: "lesson", status: "ready", title: "Directions", plan_key: "dir" }]);
  fake.seed("questions", [..."abcdefgh"].map((id) => ({ id, set_id: "set", skill_id: "skill", prompt: "Distance?" })));
});
afterEach(() => { vi.useRealTimers(); });

it("compares the same skill over adjacent local weeks and leaves flagged questions out", async () => {
  finish("old", "2026-12-23T07:59:59Z", { a: first }); // Dec 22
  finish("previous", "2026-12-23T08:00:00Z", { a: first, b: retry });
  finish("end", "2026-12-30T07:59:59Z", { c: hint });
  finish("start", "2026-12-30T08:00:00Z", { d: first });
  finish("now", "2027-01-06T02:00:00Z", { e: first, f: hint, g: skipped, h: { outcome: "flagged" } });
  const p = await parentProgress(student, today);
  expect(p.sessions.map((s) => s.id)).toEqual(["now", "start"]);
  expect(p.totals).toBe("2 of 4 correct on the first try without hints · 1 solved after a hint or another try · 1 skipped");
  expect(p.skills[0].comparison).toContain("Previous 7 days · 1 of 3");
  expect(p.suggestion).toContain("Scale");
  expect(p.win).toContain("2 correct");
});

it("avoids trends on sparse evidence, and only reports patterns across distinct questions", async () => {
  finish("then", "2026-12-27T10:00:00Z", { d: first, e: first });
  finish("now", "2027-01-05T10:00:00Z", { a: retry, b: hint, c: hint });
  const mistake = { student_id: student.id, session_id: "now", question_id: "a", verdict: "incorrect", misconception: "Mixed up units" };
  fake.seed("attempts", [mistake, mistake]);
  const p = await parentProgress(student, today);
  expect(p.skills[0].comparison).toBeNull();
  expect(p.mistakes).toEqual([]);
  expect(p.win).toContain("3 solved after");
  fake.seed("attempts", [{ ...mistake, question_id: "b" }]);
  expect((await parentProgress(student, today)).mistakes).toEqual(["Mixed up units (2 questions)"]);
});

it("shares local dates, guidance and previews without putting answer details in email", async () => {
  finish("now", "2027-01-06T02:00:00Z", { a: first, b: retry });
  fake.seed("attempts", [{ student_id: "kid", question_id: "a", session_id: "now", response_text: "12 miles", scratch: "private scratch", verdict: "correct" }]);
  const p = await parentProgress(student, today);
  const page = renderToStaticMarkup(await Progress());
  const email = renderToStaticMarkup(<ParentDigest progress={p} upcoming={[]} appUrl="https://example.org" />);
  for (const html of [page, email]) {
    expect(html).toContain("Tue, Jan 5");
    expect(html).not.toContain("Wed, Jan 6");
    expect(html).toContain("/parent/sets/next");
    expect(html).toContain(p.prompt);
    expect(html).toContain(p.suggestion);
    expect(html).not.toMatch(/mastery|slipping|getting stronger/i);
  }
  expect(page).toMatch(/Worked on maps.*<details>.*Recent answers.*<details>.*private scratch/);
  expect(email).not.toMatch(/private scratch|12 miles/);
});

it("distinguishes an unfinished session from completed practice", async () => {
  fake.seed("sessions", [{ student_id: "kid", set_id: "next", state: "active", progress: { a: first } }]);
  const p = await parentProgress(student, today);
  expect(p.totals).toContain("No sessions finished");
  expect(p.win).toBeNull();
  expect(p.next?.active).toBe(true);
  expect(renderToStaticMarkup(await Progress())).toContain("In progress");
});

it("includes upcoming homework from practice-off classes, and a tick left in the app hides nothing", async () => {
  fake.seed("profiles", [{ email: "parent@example.org", role: "parent", reminder_prefs: { digest_day: 2, alerts: false } }]);
  fake.seed("classes", [{ id: "off", name: "Art", active: false }]);
  fake.seed("assignments", [
    { title: "Draw", class_id: "off", due_date: today, dedupe_key: "draw" },
    { title: "Color", class_id: "c", due_date: today, dedupe_key: "color", student_done_at: today },
  ]);
  const r = await remindStep({ today, timezone: student.timezone, studentId: student.id, gradeLevel: null, blocked: null, outOfTime: () => false, blockIfFatal: () => false });
  expect(r.errors).toEqual([]);
  expect(messages).toHaveLength(1);
  const html = renderToStaticMarkup(messages[0]);
  expect(html).toContain("Draw (Art");
  expect(html).toContain("Color");
});

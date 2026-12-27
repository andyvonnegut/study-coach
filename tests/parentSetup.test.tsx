import { renderToStaticMarkup as render } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ timezone: "America/New_York" }), DEFAULT_PREFS: {} }));
vi.mock("@/lib/llm", () => ({ spentThisMonthUsd: async () => 8.75 }));
vi.mock("@/lib/email", () => ({ emailProvider: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/parent/actions", () => ({
  saveProfile: vi.fn(), saveSources: vi.fn(), savePracticeLimit: vi.fn(), saveClass: vi.fn(),
  createClass: vi.fn(), saveContext: vi.fn(), mergeClassInto: vi.fn(), saveAssignment: vi.fn(), deleteAssignment: vi.fn(),
}));

import Settings from "@/app/parent/settings/page";
import Add from "@/app/parent/add/page";
import Classes from "@/app/parent/classes/page";
import Course from "@/app/parent/classes/[id]/page";

beforeEach(() => {
  fake = new FakeDb();
  vi.stubEnv("ALLOWED_EMAILS", "parent@example.org:parent,kid@example.org:student");
  fake.seed("profiles", [{ id: "parent", email: "parent@example.org", role: "parent" }]);
  fake.rows("settings")[0].asked_sets_daily_usd = 2.25;
});

it("guides first use, keeps saved practice limits before first student login and separates Classroom from manual runs", async () => {
  const html = render(await Settings());
  for (const item of ['id="classroom"', "/parent/add", "Google Apps Script", "Use a Mac at home", "Reload Settings", "/parent/curriculum", "first sign-in", 'value="2.25"', "/parent/email"]) expect(html).toContain(item);
  expect(html.indexOf("Family and notifications")).toBeLessThan(html.indexOf("Advanced settings"));
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Daily run and manual start.*does not fetch Google Classroom updates.*Run now<\/button>/);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Spreadsheet and calendar sources.*sheet_csv_url.*ics_url/);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Recent runs and errors/);
  const classes = render(await Classes());
  expect(classes).toContain("/parent/settings#classroom");
  expect(classes).toContain("/parent/add");
});

it("reports a partial update honestly and keeps family controls visible", async () => {
  fake.seed("classroom_runs", [{ ok: true, received_at: new Date().toISOString(), courses: 3, items: 9, problems: ["Missing slides"] }]);
  fake.seed("profiles", [{ id: "kid", email: "kid@example.org", role: "student", grade_level: 7 }]);
  const html = render(await Settings());
  for (const item of ["Incomplete", "Missing slides", "3 classes", "9 items", "grade_level", "daily_enabled", "weekly_enabled", "alerts", "$8.75"]) expect(html).toContain(item);
  expect(html).not.toContain("Up to date");
  expect(html).not.toContain("digest_time");
});

it("puts import results first and keeps technical formats and history collapsed", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  fake.seed("classes", [{ id: "c", name: "Art" }]);
  fake.seed("imports", [{ id, class_id: "c", source: "paste", status: "processed" }]);
  fake.seed("assignments", [{ id: "a", class_id: "c", title: "Draw a tree", source_import_ids: [id] }]);
  const html = render(await Add({ searchParams: Promise.resolve({ class: "c", imports: id }) }));
  expect(html.indexOf("Check the results")).toBeLessThan(html.indexOf("Assignment or class notes"));
  expect(html).toContain("/parent/homework/a");
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Import structured data.*JSON/);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>Recent imports.*parent\/add\?imports=/);
  expect(html).toMatch(/<option value="c" selected="">Art/);
});

it("keeps practice controls, links and tutor summaries above advanced class tools", async () => {
  fake.seed("classes", [{ id: "c", name: "Science" }, { id: "d", name: "Science lab" }]);
  fake.seed("class_context", [{ class_id: "c", version: 1, doc: { current_unit: "Seasons", topics_covered: [], skills: [], teacher_question_styles: [], student_strengths: [], recurring_mistakes: [], notes: [], upcoming_assessments: [] } }]);
  const html = render(await Course({ params: Promise.resolve({ id: "c" }) }));
  for (const item of ["Write practice", "Seasons", "/parent/homework?class=c", "/parent/add?class=c"]) expect(html).toContain(item);
  expect(html).not.toContain("Please check");
  for (const title of ["Edit class details", "Edit tutor notes", "Version history", "Correct assignments", "Merge duplicate classes"]) {
    expect(html).toMatch(new RegExp(`<details><summary[^>]*>${title}`));
  }
});

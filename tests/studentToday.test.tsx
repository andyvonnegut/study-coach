import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import StudentHome from "@/app/(student)/page";
import { StudentNav } from "@/app/(student)/StudentNav";
import { studentWorkload } from "@/lib/student/workload";
import { studentPractice } from "@/lib/student/recommend";

const profile = { id: "sam", display_name: "Sam", timezone: "America/New_York" };
let fake: FakeDb;
let path: string;
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => profile }));
vi.mock("@/lib/llm", () => ({ getLlmStatus: async () => null }));
vi.mock("next/navigation", () => ({ usePathname: () => path }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-06T01:00:00Z")); // Tuesday the 5th in the student's zone
  fake = new FakeDb();
  fake.seed("classes", [{ id: "eng", name: "English" }]);
});
afterEach(() => { vi.useRealTimers(); });
const html = async () => renderToStaticMarkup(await StudentHome({ searchParams: Promise.resolve({}) }));
const task = (id: string, date: string, more = {}) => ({ id, title: id, class_id: "eng", due_date: date, dedupe_key: id, ...more });
const set = (id: string, kind: string, more = {}) => ({ id, title: id, kind, plan_key: id, status: "ready", class_id: "eng", ...more });

describe("Today", () => {
  it("opens the most urgent assignment directly before optional practice, with a calendar and no duplication", async () => {
    fake.seed("assignments", [
      task("Story", "2027-01-05", { source_url: "https://example.com/worksheet" }),
      // a tick left in the app from before counts for nothing: Classroom has not seen this handed in
      task("Returned", "2027-01-04", { student_done_at: "2027-01-04T10:00:00Z" }),
      task("Poem", "2027-01-06"), task("Exam", "2027-01-11"),
      task("Essay", "2027-01-06"), task("Quiz", "2027-01-06"),
    ]);
    fake.seed("question_sets", [set("Practice a story", "assignment", { assignment_id: "Story" })]);
    const page = await html();
    expect(page).toContain("1 due today · 1 to catch up");
    expect(page).toContain('href="https://example.com/worksheet"');
    expect(page.indexOf(">Story<")).toBeLessThan(page.indexOf("Optional practice"));
    expect(page.match(/>Story</g)).toHaveLength(1);
    expect(page).toContain("Tomorrow");
    expect(page).toContain("Busy day");
    expect(page).toContain("Next week · Mon, Jan 11");
  });

  it("keeps stale and missing-only lists clear of all-clear language, whatever the student ticked earlier", async () => {
    expect(await html()).toContain("No open homework in the last update");
    fake.seed("classroom_runs", [{ ok: true, received_at: new Date().toISOString() }]);
    fake.seed("assignments", [task("Old", "2026-12-01")]);
    expect(await html()).toContain("Catch up · Was due");
    fake.rows("assignments")[0].student_done_at = new Date().toISOString();
    const page = await html();
    expect(page).toContain("Catch up · Was due");
    expect(page).not.toContain("Awaiting confirmation");
    expect(page).not.toContain("caught up");
  });

  it("uses real deadlines, active work and skills, filtering obsolete recommendations without changing the library", async () => {
    fake.seed("assignments", [
      task("test", "2027-01-06", { type: "test" }), task("done", "2027-01-05", { status: "submitted" }),
      task("late", "2027-01-02"), task("claim", "2027-01-06", { parent_mark: "done" }),
    ]);
    fake.seed("question_sets", [
      set("review", "test_review", { assignment_id: "test", target_date: "2026-12-01" }),
      ...["late", "done", "claim", "unknown"].map((id) => set(id, "assignment", { assignment_id: id })),
      set("skills", "spaced_review", { target_date: "2027-01-08" }),
      set("current", "lesson"), set("extra", "lesson"), set("finished", "lesson"),
    ]);
    fake.seed("sessions", [
      { student_id: profile.id, set_id: "current", state: "active" },
      { student_id: profile.id, set_id: "finished", state: "finished" },
    ]);
    const choices = await studentPractice(profile.id, await studentWorkload(profile));
    expect(choices.map((s) => s.id)).toEqual(["review", "current", "skills", "extra"]);
    expect(choices[0].reason).toBe("Due tomorrow");
    expect(choices[2].reason).toBe("Skills review");
    expect(fake.rows("question_sets")).toHaveLength(9);
  });

  it("leads with upcoming schoolwork when there is nothing due today", async () => {
    fake.seed("classroom_runs", [{ ok: true, received_at: new Date().toISOString() }]);
    fake.seed("assignments", [task("English project", "2027-01-10", { type: "project" })]);
    const page = await html();
    expect(page).toContain("Nothing due today");
    expect(page).toContain("Get ahead · Due Sun, Jan 10");
    expect(page).toContain("English project");
    expect(page).not.toContain("caught up");
  });

  it("lights the Homework and Practice buttons while there is something of each to do, and keeps assigned practice out of the optional card", async () => {
    const buttons = (page: string) => page.split('aria-label="To do"')[1].split("</nav>")[0];
    let page = await html();
    expect(buttons(page).match(/data-lit="false"/g)).toHaveLength(2);
    expect(buttons(page)).toContain('href="/practice"');

    fake.seed("assignments", [task("Poem", "2027-01-06"), task("Old", "2026-12-01")]);
    fake.seed("question_sets", [set("Fractions practice", "lesson", { build: { size: 10, parts: 1, est_usd: 0.8, written: true } }), set("Being written", "lesson", { status: "draft", build: { size: 10, parts: 1, est_usd: 0.8 } })]);
    fake.seed("practice_assignments", [
      { set_id: "Fractions practice", student_id: profile.id, due_date: "2027-01-06", created_at: "2027-01-05T12:00:00Z" },
      { set_id: "Being written", student_id: profile.id, due_date: "2027-01-07", created_at: "2027-01-05T12:00:00Z" },
    ]);
    page = await html();
    expect(buttons(page).match(/data-lit="true"/g)).toHaveLength(2);
    expect(buttons(page)).toMatch(/href="\/homework"[^>]*>.*Homework.*2 to do/);
    // only what is written and ready to start is counted
    expect(buttons(page)).toMatch(/href="\/practice\/assigned"[^>]*>.*Practice.*1 assigned/);
    expect(page.split("Optional practice")[1]).not.toContain("Fractions practice");

    // finished after it was assigned: nothing left to light the button
    fake.seed("sessions", [{ student_id: profile.id, set_id: "Fractions practice", state: "finished", finished_at: "2027-01-05T20:00:00Z" }]);
    page = await html();
    expect(buttons(page)).toMatch(/data-lit="false"[^>]*href="\/practice"|href="\/practice"[^>]*data-lit="false"/);
  });

  it.each([
    ["/", "Today"], ["/homework", "Homework"], ["/homework/work/123", "Homework"],
    ["/practice", "Practice"], ["/practice/assigned", "Practice"], ["/practice/sets/123", "Practice"], ["/practice/123", "Practice"],
    ["/lessons", "Lessons"], ["/lessons/review", "Lessons"], ["/grades", "Grades"],
  ])("keeps all student tabs in order on %s", (url, active) => {
    path = url;
    const nav = renderToStaticMarkup(<StudentNav />);
    const links = nav.split("<nav")[1].split("</nav>")[0];
    expect([...links.matchAll(/>([^<>]+)<\/a>/g)].map((m) => m[1])).toEqual(["Today", "Homework", "Practice", "Lessons", "Grades"]);
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    expect(nav).toMatch(new RegExp(`aria-current="page"[^>]*>${active}<`));
    expect(nav).toContain("Account");
  });
});

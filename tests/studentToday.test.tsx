import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import { timeBlocks } from "@/app/(student)/plan/TimePlan";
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
      task("Returned", "2027-01-04", { student_done_at: "2027-01-04T10:00:00Z" }),
      task("Poem", "2027-01-06"), task("Exam", "2027-01-11"),
      task("Essay", "2027-01-06"), task("Quiz", "2027-01-06"),
    ]);
    fake.seed("question_sets", [set("Practice a story", "assignment", { assignment_id: "Story" })]);
    const page = await html();
    expect(page).toContain("1 due today · 1 to confirm");
    expect(page).toContain('href="https://example.com/worksheet"');
    expect(page.indexOf(">Story<")).toBeLessThan(page.indexOf("Optional practice"));
    expect(page.match(/>Story</g)).toHaveLength(1);
    expect(page).toContain("Tomorrow");
    expect(page).toContain("Busy day");
    expect(page).toContain("Next week · Mon, Jan 11");
  });

  it("keeps stale, missing-only and pending-only lists clear of all-clear language", async () => {
    expect(await html()).toContain("No open homework in the last update");
    fake.seed("classroom_runs", [{ ok: true, received_at: new Date().toISOString() }]);
    fake.seed("assignments", [task("Old", "2026-12-01")]);
    expect(await html()).toContain("Catch up · Was due");
    fake.rows("assignments")[0].student_done_at = new Date().toISOString();
    const page = await html();
    expect(page).toContain("Awaiting confirmation");
    expect(page).not.toContain("caught up");
  });

  it("uses real deadlines, active work and skills, filtering obsolete recommendations without changing the library", async () => {
    fake.seed("assignments", [
      task("test", "2027-01-06", { type: "test" }), task("done", "2027-01-05", { status: "submitted" }),
      task("late", "2027-01-02"), task("claim", "2027-01-06", { student_done_at: "2027-01-05" }),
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

  it("puts a personal deadline before future schoolwork and exposes controls for the student's own plan", async () => {
    fake.seed("student_tasks", [
      { student_id: profile.id, title: "Bring notebook", due_date: "2027-01-05", class_id: "eng" },
      { student_id: profile.id, title: "Pack calculator", completed: true },
      { student_id: "someone", title: "Private task" },
    ]);
    fake.seed("assignments", [task("English project", "2027-01-10", { type: "project" })]);
    const page = await html();
    expect(page).toContain("1 due today");
    expect(page).not.toContain("Nothing due today");
    expect(page).not.toContain("caught up");
    expect(page).not.toContain("Private task");
    expect(page.indexOf("Bring notebook")).toBeLessThan(page.indexOf("English project"));
    for (const action of ["Add task", "Save task", "Edit task", "Remove this task", "Move study step", "Finished in my plan", "Undo"]) {
      expect(page).toContain(action);
    }
    expect(page).toContain('max="2027-01-10"');
    expect(page).toContain('id="my-plan"');
  });

  it("budgets short blocks and links to existing practice, schoolwork and hand-ins", () => {
    const tasks = [{ title: "Story", href: "/homework#task-1" }, { title: "Test", href: "/homework#task-2" }];
    const practice = { title: "Reading", href: "/practice/start?set=1" };
    const quick = timeBlocks("5 min", tasks, practice);
    expect(quick[0].target.href).toBe(practice.href);
    expect(quick[0].tip).toContain("pause");
    for (const duration of ["5 min", "15 min", "30 min"] as const) {
      const blocks = timeBlocks(duration, tasks);
      expect(blocks.reduce((n, b) => n + b.minutes, 0)).toBe(parseInt(duration));
      expect(blocks[0].target).toBe(tasks[0]);
    }
    expect(timeBlocks("Evening", tasks).map((b) => b.target.href)).toEqual([tasks[0].href, tasks[1].href, "/homework"]);
    expect(timeBlocks("5 min", [])[0].target.href).toBe("/lessons");
  });

  it("keeps the three destinations visible, highlights nested paths and exposes both Study views", () => {
    path = "/homework/work/123";
    const nav = renderToStaticMarkup(<StudentNav />);
    expect(nav).toMatch(/aria-current="page"[^>]*>Homework/);
    expect(nav).toContain("Account");
    path = "/lessons";
    const study = renderToStaticMarkup(<StudentNav />);
    expect(study).toMatch(/aria-current="page"[^>]*>Study/);
    expect(study).toMatch(/aria-current="page"[^>]*>Lessons/);
    expect(study).toContain(">Practice<");
  });
});

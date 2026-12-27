import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ timezone: "Asia/Tokyo" }), DEFAULT_PREFS: {} }));
vi.mock("@/app/parent/actions", () => ({ setHomeworkMark: async () => undefined }));

import Today from "@/app/parent/page";
import Homework from "@/app/parent/homework/page";
import { buildDailyUpdate } from "@/lib/daily";
import { markHomework } from "@/lib/homework-marks";

beforeEach(async () => {
  fake = new FakeDb();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-06T03:00:00Z")); // Jan 5 where the student lives
  await fake.from("profiles").insert({ id: "student", display_name: "Sam Student", role: "student", timezone: "America/Los_Angeles" });
});
afterEach(() => { vi.useRealTimers(); });

it("offers two ways to begin without a stack of empty cards", async () => {
  const html = renderToStaticMarkup(await Today());
  expect(html).toContain("Add schoolwork");
  expect(html).toContain("Set up Classroom");
  expect(html).not.toContain("No missing work");
});

it("shows the same actionable groups across Today, Homework and email, including practice-off classes", async () => {
  await fake.from("classes").insert({ id: "c", name: "Geography", active: false });
  await fake.from("classroom_runs").insert({ ok: true, received_at: "2027-01-03T18:00:00Z" });
  const work = [
    { title: "Late", due_date: "2027-01-04" },
    { title: "No date", status: "missing" },
    { title: "Check it", status: "missing", due_date: "2027-01-03", student_done_at: "2027-01-04" },
    { title: "First map", due_date: "2027-01-05" },
    { title: "Second map", due_date: "2027-01-06" },
    { title: "Last map", due_date: "2027-01-12" },
    { title: "Later quiz", due_date: "2027-01-13" },
    { title: "Old work", due_date: "2026-11-01" },
  ];
  await fake.from("assignments").insert(work.map((a) => ({ ...a, id: a.title, class_id: "c", dedupe_key: a.title })));
  const html = renderToStaticMarkup(await Today());
  const list = renderToStaticMarkup(await Homework({ searchParams: Promise.resolve({}) }));
  for (const page of [html, list]) {
    // "Check it" carries a tick the student left in the app: it counts for nothing, so it is missing like the rest
    expect(page).toMatch(/Missing or overdue <span[^>]*>4</);
    expect(page).not.toContain("says done");
    expect(page).not.toContain("To confirm");
    expect(page).toContain("Due today");
  }
  expect(list.indexOf("Late")).toBeLessThan(list.indexOf("Check it"));
  expect(list.indexOf("Check it")).toBeLessThan(list.indexOf("First map"));
  for (const page of [html, list]) {
    expect(page).toContain("/parent/homework/First map");
    expect(page).toContain("/parent/homework/Last map");
  }
  expect(list).toContain("Later quiz");
  expect(html).not.toContain("Later quiz");
  expect(html).toContain("may be out of date");
  const daily = await buildDailyUpdate();
  expect(daily.missing.map((a) => a.title)).toContain("Check it");
  expect(daily.missing).toHaveLength(3);
  expect(daily.olderMissing).toEqual([{ className: "Geography", count: 1 }]);
  expect(daily.due.map((a) => a.title)).toEqual(["First map", "Second map", "Last map"]);
});

it("preserves a student's checkmark on undo and never calls an unpracticed set finished", async () => {
  fake.seed("classes", [{ id: "c", name: "Geography" }]);
  await fake.from("assignments").insert({ id: "a", title: "Map", class_id: "c", due_date: "2027-01-06", student_done_at: "2027-01-05" });
  await fake.from("question_sets").insert({ id: "s", class_id: "c", title: "Map skills", assignment_id: "a", status: "ready" });
  await markHomework("a", "parent_done", "2027-01-05");
  const html = renderToStaticMarkup(await Today());
  expect(html).toContain("Map skills");
  expect(html).not.toContain("Preview Map skills"); // no recommendation after the assignment closed
  expect(html).not.toContain("Practice finished");
  const list = renderToStaticMarkup(await Homework({ searchParams: Promise.resolve({ marked: "a" }) }));
  expect(list).toContain("Marked done by parent");
  expect(list).toContain("Undo");
  expect(await markHomework("a", "parent_undo", "2027-01-05")).toMatchObject({ parent_mark: null, student_done_at: "2027-01-05" });
  expect((await buildDailyUpdate()).done).toEqual([]);
  await fake.from("sessions").insert({ student_id: "student", set_id: "s", state: "finished" });
  expect(renderToStaticMarkup(await Today())).toContain("Practice finished");
});

it("puts earlier deadlines first and omits Classroom times after a date correction", async () => {
  fake.seed("classes", [{ id: "c", name: "Geography" }]);
  for (const [title, time, date] of [["Later", "16:30", "2027-01-05"], ["Earlier", "08:30", "2027-01-05"], ["Changed", "12:00", "2027-01-06"]]) {
    fake.seed("classwork", [{ id: title, class_id: "c", external_id: title, title, due_time: time, due_date: date }]);
    fake.seed("assignments", [{ id: title, class_id: "c", classwork_id: title, dedupe_key: title, title, due_date: "2027-01-05" }]);
  }
  for (const page of [await Today(), await Homework({ searchParams: Promise.resolve({}) })]) {
    const html = renderToStaticMarkup(page);
    expect(html).toMatch(/Earlier.*8:30 AM.*Later.*4:30 PM/);
    expect(html).not.toContain("12:00 PM");
  }
  const data = await buildDailyUpdate();
  expect(data.due.map((a) => a.due)).toEqual(["today at 8:30 AM", "today at 4:30 PM", "today"]);
});

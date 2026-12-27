import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import Grades from "@/app/(student)/grades/page";
import type { AspenItem } from "@/lib/aspen/snapshot";
import { studentGrades } from "@/lib/student/grades";

const profile = { id: "kid", timezone: "America/New_York" };
const auth = vi.fn(async (role: string) => {
  if (role !== "student") throw new Error("Student access required");
  return profile;
});
let fake: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: (role: string) => auth(role) }));

const due = "2025-10-02";
const quiz = { course: "Math", title: "Quiz", score: "0/10", due, assigned: null };
const book = (items: AspenItem[]) =>
  fake.seed("aspen_gradebooks", [{ student_id: "kid", taken_at: "2025-10-04T01:30:00Z", items }]);
const work = { id: "w", class_id: "m", title: "Quiz", due_date: due, external_id: "work", source_url: "https://example.com/quiz", grade: "8/10" };
const page = async (params = {}) => renderToStaticMarkup(await Grades({ searchParams: Promise.resolve(params) }));

beforeEach(() => {
  fake = new FakeDb();
  fake.seed("classes", [{ id: "m", name: "Math", aliases: ["Mathematics"] }, { id: "s", name: "Science" }]);
  fake.seed("classwork", [work, { ...work, id: "lesson", external_id: "l", category: "lesson", title: "Notes" }]);
  fake.seed("assignments", [{ id: "a", title: "Quiz", class_id: "m", due_date: due, dedupe_key: "a", classwork_id: "w" },
    { id: "b", title: "Future work", class_id: "m", due_date: "2099-01-01", dedupe_key: "b" }]);
});

describe("Grades", () => {
  it("joins homework to its linked gradebook entry even when the two word the title differently", async () => {
    fake.rows("assignments")[0].gradebook = { course: "Mathematics", title: "Unit 1 Check A", due, score: "7/10", taken_at: "2025-10-04T01:30:00Z" };
    book([{ ...quiz, title: "Unit 1 Check A", course: "Mathematics", score: "7/10" }]);
    const html = await page();
    expect(html).toContain("Past work (1)");
    expect(html).toContain("7/10");
    expect(html).not.toContain("Unit 1 Check A");
  });

  it("joins linked homework once, preserves Aspen scores and orders by date", async () => {
    book([{ ...quiz, title: "QUIZ", course: "Mathematics" }, { ...quiz, title: "Paper", due: "2025-10-03", score: null },
      { ...quiz, title: "Lab", course: "Science", score: "Exempt" }, { ...quiz, title: "Draft", score: "Missing" }]);
    const html = await page();
    expect(auth).toHaveBeenCalledWith("student");
    expect(html).toContain("Past work (4)");
    expect(html).toContain("https://example.com/quiz");
    expect(html).toContain("0/10");
    expect(html).not.toMatch(/8\/10|Notes|Future work/);
    expect(html.indexOf("Paper")).toBeLessThan(html.indexOf("Quiz"));
    expect(html).toContain("Not graded");
    expect(html).toContain("Missing");
    expect(html).toContain("Exempt");
    expect(html).toContain("Aspen hasn’t updated recently");
    expect(await page({ class: "s" })).not.toContain("Quiz");
  });

  it("filters to Aspen, preserving class selection and excluding future ungraded items", async () => {
    book([{ ...quiz, title: "Report", score: "Ungraded" }, { ...quiz, title: "Next", score: "Ungraded", due: "2099-01-01" },
      { ...quiz, course: "Science", title: "Lab" }]);
    const html = await page({ source: "aspen", class: "m" });
    expect(html).toContain("Report");
    expect(html).toContain("Not graded");
    expect(html).not.toMatch(/Next|Lab|Quiz|No Aspen match/);
    expect(html).toContain("/grades?class=s&amp;source=aspen");
    expect(html).toContain('href="/grades?class=m">All work');
  });

  it("keeps ambiguous, misdated and unmatched records separate", async () => {
    book([quiz, { ...quiz, score: "A" }, { ...quiz, due: "2025-10-01" }, { ...quiz, course: "Science" }]);
    const { history } = await studentGrades(profile);
    expect(history).toHaveLength(5);
    expect(history.find((r) => r.url)?.score).toBeNull();
    expect(await page()).toContain("No Aspen match");
  });

  it("shows history before sync without exposing other students' records", async () => {
    fake.seed("aspen_gradebooks", [{ student_id: "other", items: [{ ...quiz, title: "Private" }] }]);
    const html = await page();
    expect(html).toContain("Aspen hasn’t synced");
    expect(html).toContain("Quiz");
    expect(html).not.toMatch(/Private|8\/10|0\/10/);
  });

  it("keeps scores after a failed sync and paginates across database batches", async () => {
    book([quiz]);
    fake.seed("aspen_runs", [{ student_id: "kid", failure: "signed_out" }]);
    fake.seed("classwork", Array.from({ length: 501 }, (_, i) => ({ ...work, id: String(i), external_id: String(i), title: "Task " + i })));
    const html = await page();
    expect(html).toContain("Past work (502)");
    expect(html).toContain("Page 1 of 13");
    expect(html).toContain("0/10");
    expect(html).toContain("Aspen needs a new sign-in");
  });
});

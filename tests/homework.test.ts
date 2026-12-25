import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));

const callStructured = vi.fn();
vi.mock("@/lib/llm", () => ({
  callStructured: (...a: unknown[]) => callStructured(...a),
  streamWithTool: vi.fn(),
  modelFor: (tier: string) => `mock-${tier}`,
  getLlmStatus: async () => null,
  spentThisMonthUsd: async () => 0,
}));

import { buildDailyUpdate, sendDailyUpdate } from "@/lib/daily";
import { groupHomework, homeworkState } from "@/lib/homework";
import { markHomework } from "@/lib/homework-marks";
import { createImport, ensureClass } from "@/lib/ingest";
import { mergeClasses } from "@/lib/ingest/merge";
import { assignmentFromBlock, courseIdFrom, importsFromArchive, parseArchive } from "@/lib/ingest/sources/gdoc";
import { planSets } from "@/lib/pipeline/plan";
import { processImport } from "@/lib/pipeline/steps/extract";
import { refineClass } from "@/lib/pipeline/steps/refine";
import type { AssignmentRow, ClassRow, ImportRow } from "@/lib/types";

/** Synthetic data in the doc's current block format. No real names. */
const block = (o: { cls: string; title: string; due?: string; status?: string; id: string; reviewed?: string; instructions?: string }) => `[ASSIGNMENT]
class: ${o.cls}
teacher: Pat Rivera
title: ${o.title}
posted: 2027-01-04
due: ${o.due ?? "not shown"}
points: 100
status: ${o.status ?? "Assigned"}
grade: 
detail_reviewed_at: ${o.reviewed ?? "2027-01-05 14:00 ET"}
source: https://classroom.google.com/u/2/c/COURSEALG1/a/${o.id}/details
reminder_needed: yes: finish and turn in
completion_evidence: none
materials: Worksheet — https://drive.google.com/file/d/EXAMPLE/view
instructions:
${o.instructions ?? "Complete the worksheet."}
work_review: not reviewed
teacher_feedback: none
[END]`;
const course = (cls: string, checked: string, notes = "No new academic work verified.") => `[COURSE]
class: ${cls}
checked: ${checked}
stream: https://classroom.google.com/u/2/c/COURSEALG1
classwork: https://classroom.google.com/u/2/w/COURSEALG1/t/all
notes:
${notes}
[END]`;
const day = (date: string, ...blocks: string[]) => `=== DAY ${date} ===\n\n${blocks.join("\n\n")}\n\n=== END DAY ===\n`;

const today = "2027-01-05";

async function ingest(doc: string) {
  for (const { meta, ...item } of importsFromArchive(doc)) {
    const cls = await ensureClass(item.className, { teacher: meta.teacher, active: true, externalId: meta.courseId, askModel: true });
    await createImport({ ...item, classId: cls.id });
  }
  for (const imp of fake.rows<ImportRow>("imports").filter((i) => i.status === "pending")) await processImport(imp, today);
}
const hw = () => fake.rows<AssignmentRow>("assignments");
const calls = (purpose: string) => callStructured.mock.calls.filter(([c]) => c.purpose === purpose).length;

beforeEach(() => {
  fake = new FakeDb();
  callStructured.mockReset();
  callStructured.mockImplementation(async (call: { purpose: string }) => {
    if (call.purpose === "extract") return { class_name: null, assignments: [], unit_info: { current_unit: null, topics: [], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [] }, contained_instructions: false };
    if (call.purpose === "changes") return { candidates: [], context_changed: false, summary: "No change." };
    if (call.purpose === "class-match") return { match: null };
    throw new Error(`unexpected model call: ${call.purpose}`);
  });
  vi.stubEnv("ALLOWED_EMAILS", "kid@example.com:student,parent@example.com:parent");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("GMAIL_USER", "");
  vi.stubEnv("GMAIL_APP_PASSWORD", "");
});

describe("doc parser, current block format", () => {
  it("reads status wording, timed and missing due dates, the course id and the extra fields", () => {
    const [d] = parseArchive(day(today, block({ cls: "P2 Algebra 1", title: "7-1 Extra Practice", due: "2027-01-09 20:51 ET", status: "Turned in late", id: "A1" }), block({ cls: "P2 Algebra 1", title: "Unit 7 Test", id: "A2", status: "Missing" })));
    const [late, test] = d.blocks.map((b) => assignmentFromBlock(b)!);
    expect(late).toMatchObject({ due_date: "2027-01-09", status: "submitted", description: "Complete the worksheet." });
    expect(late.extra).toMatchObject({ classroom_status: "Turned in late", posted_date: "2027-01-04", points: "100", grade: null, note: "yes: finish and turn in" });
    expect(test).toMatchObject({ due_date: null, status: "missing", type: "test" });
    expect(d.blocks[0].fields.work_review).toBe("not reviewed"); // fields after the instructions are not swallowed into them
    expect(courseIdFrom("https://classroom.google.com/u/2/c/COURSEALG1/a/A1/details")).toBe("COURSEALG1");
    expect(importsFromArchive(day(today, course("P2 Algebra 1", today)))[0].meta.courseId).toBe("COURSEALG1");
  });

  it("gives the same import hash when only review timestamps differ", () => {
    const a = importsFromArchive(day("2027-01-05", block({ cls: "Algebra 1", title: "W1", id: "A1" }), course("Algebra 1", "2027-01-05")))[0];
    const b = importsFromArchive(day("2027-01-06", block({ cls: "Algebra 1", title: "W1", id: "A1", reviewed: "2027-01-06 14:02 ET" }), course("Algebra 1", "2027-01-06")))[0];
    expect(a.hashOf).toBe(b.hashOf);
  });
});

describe("class identity", () => {
  it("keeps one class when the school renames it, using the course id", async () => {
    const first = await ensureClass("Algebra 1", { externalId: "COURSEALG1" });
    const again = await ensureClass("Period 2 Algebra 1", { externalId: "COURSEALG1" });
    expect(again.id).toBe(first.id);
    expect(fake.rows<ClassRow>("classes")).toHaveLength(1);
    expect(fake.rows<ClassRow>("classes")[0]).toMatchObject({ name: "Algebra 1", aliases: ["Period 2 Algebra 1"] });
    expect((await ensureClass("period 2 algebra 1")).id).toBe(first.id); // found by its other name
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("asks the model about an unknown name, and trusts only a confident match", async () => {
    const ela = await ensureClass("ELA", { teacher: "Lee" });
    callStructured.mockResolvedValueOnce({ match: 1 });
    expect((await ensureClass("A Block Lee", { teacher: "Lee", externalId: "COURSEELA", askModel: true })).id).toBe(ela.id);
    expect(fake.rows<ClassRow>("classes")[0]).toMatchObject({ external_id: "COURSEELA", aliases: ["A Block Lee"] });
    callStructured.mockResolvedValueOnce({ match: null });
    const art = await ensureClass("Art 8", { externalId: "COURSEART", askModel: true });
    expect(art.id).not.toBe(ela.id);
    // a class already tied to another course is never offered as a candidate
    callStructured.mockClear();
    await ensureClass("Mystery", { externalId: "COURSEX", askModel: true });
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("creates the class when the model is unavailable, rather than blocking the import", async () => {
    await ensureClass("ELA");
    callStructured.mockRejectedValueOnce(new Error("down"));
    expect((await ensureClass("Block A", { askModel: true })).name).toBe("Block A");
  });

  it("merges a duplicate class into the original", async () => {
    const a = await ensureClass("Algebra 1");
    const b = await ensureClass("P2 Algebra 1 (dup)", { externalId: "COURSEALG1" });
    await fake.from("assignments").insert({ id: "x1", class_id: a.id, title: "Worksheet 1", due_date: "2027-01-08", status: "assigned", source_url: null, materials: [], source_import_ids: [], dedupe_key: "k1", description: "", last_seen: "2027-01-04" });
    await fake.from("assignments").insert({ id: "x2", class_id: b.id, title: "Worksheet 1", due_date: "2027-01-08", status: "submitted", source_url: null, materials: [], source_import_ids: [], dedupe_key: "k2", description: "", last_seen: "2027-01-05" });
    await fake.from("assignments").insert({ id: "x3", class_id: b.id, title: "Worksheet 2", due_date: null, status: "assigned", source_url: null, materials: [], source_import_ids: [], dedupe_key: "k3", description: "" });
    expect(await mergeClasses(b.id, a.id)).toEqual({ moved: 1, merged: 1 });
    expect(fake.rows<ClassRow>("classes")).toHaveLength(1);
    expect(fake.rows<ClassRow>("classes")[0]).toMatchObject({ name: "Algebra 1", external_id: "COURSEALG1", aliases: ["P2 Algebra 1 (dup)"] });
    expect(hw().map((r) => [r.id, r.class_id, r.status])).toEqual([["x1", a.id, "submitted"], ["x3", a.id, "assigned"]]);
  });
});

describe("only new work is added", () => {
  const dayOne = day("2027-01-05", block({ cls: "Algebra 1", title: "Worksheet 1", due: "2027-01-08", id: "A1" }), block({ cls: "Algebra 1", title: "Worksheet 2", id: "A2", status: "Missing" }), course("Algebra 1", "2027-01-05"));

  it("records each item once and logs it as new", async () => {
    await ingest(dayOne);
    expect(hw().map((a) => [a.title, a.status, a.classroom_status, a.first_seen])).toEqual([["Worksheet 1", "assigned", "Assigned", "2027-01-05"], ["Worksheet 2", "missing", "Missing", "2027-01-05"]]);
    expect(fake.rows<{ kind: string }>("homework_changes").map((c) => c.kind)).toEqual(["new", "new"]);
    expect(fake.rows("class_days")[0]).toMatchObject({ day: "2027-01-05", verdict: "new_work", new_count: 2 });
  });

  it("leaves an item the Classroom collector has on record to the collector", async () => {
    const cls = await ensureClass("Algebra 1", { active: true, externalId: "COURSEALG1" });
    await fake.from("classwork").insert({ class_id: cls.id, external_id: "A2", kind: "assignment", title: "Worksheet 2", materials: [], submitted: [], removed_at: null });
    await ingest(dayOne);
    // Worksheet 2 has no due date: the collector's record says it is not homework, and the doc does not add it back
    expect(hw().map((a) => a.title)).toEqual(["Worksheet 1"]);
    expect(fake.rows<{ kind: string }>("homework_changes").map((c) => c.kind)).toEqual(["new"]);
  });

  it("a next day with only new timestamps adds nothing and calls no model", async () => {
    await ingest(dayOne);
    callStructured.mockClear();
    await ingest(dayOne + day("2027-01-06", block({ cls: "Algebra 1", title: "Worksheet 1", due: "2027-01-08", id: "A1", reviewed: "2027-01-06 14:00 ET" }), block({ cls: "Algebra 1", title: "Worksheet 2", id: "A2", status: "Missing", reviewed: "2027-01-06 14:00 ET" }), course("Algebra 1", "2027-01-06")));
    expect(fake.rows("imports")).toHaveLength(1); // identical content is not even stored again
    expect(hw()).toHaveLength(2);
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("a status change updates the same row, logs it, and marks it done", async () => {
    await ingest(dayOne);
    callStructured.mockClear();
    await ingest(dayOne + day("2027-01-06", block({ cls: "P2 Algebra 1", title: "Worksheet 1", due: "2027-01-08", id: "A1" }), block({ cls: "P2 Algebra 1", title: "Worksheet 2", id: "A2", status: "Turned in" }), course("P2 Algebra 1", "2027-01-06")));
    expect(fake.rows("classes")).toHaveLength(1); // renamed class, same course
    expect(hw()).toHaveLength(2);
    expect(hw()[1]).toMatchObject({ status: "submitted", classroom_status: "Turned in", last_seen: "2027-01-06" });
    expect(homeworkState(hw()[1], "2027-01-06")).toBe("done");
    expect(fake.rows<{ kind: string; from_value: string; to_value: string }>("homework_changes").slice(2)).toMatchObject([{ kind: "status", from_value: "Missing", to_value: "Turned in" }]);
    expect(fake.rows("class_days")[1]).toMatchObject({ day: "2027-01-06", verdict: "minor", new_count: 0, updated_count: 1, unchanged_count: 1, context_changed: false });
    expect(calls("extract") + calls("changes")).toBe(0); // links settle identity; the class notes did not change
  });

  it("asks the model when the other class text changed, and believes it about what is new", async () => {
    await ingest(dayOne);
    callStructured.mockClear();
    callStructured.mockImplementation(async (call: { purpose: string }) => {
      if (call.purpose === "extract") return { class_name: "Algebra 1", assignments: [{ class_name: "Algebra 1", title: "Worksheet One (packet)", description: "", due_date: "2027-01-08", type: "homework", status: "assigned", materials: [], source_url: null }, { class_name: "Algebra 1", title: "Unit 7 Quiz", description: "", due_date: "2027-01-12", type: "quiz", status: "assigned", materials: [], source_url: null }], unit_info: { current_unit: "Unit 7", topics: [], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [] }, contained_instructions: false };
      return { candidates: [{ same_as: 1 }, { same_as: null }], context_changed: true, summary: "A Unit 7 quiz was announced for January 12." };
    });
    await ingest(dayOne + day("2027-01-06", course("Algebra 1", "2027-01-06", "Quiz on Unit 7 next Tuesday. Finish the worksheet packet.")));
    expect(calls("changes")).toBe(1);
    expect(hw().map((a) => a.title)).toEqual(["Worksheet 1", "Worksheet 2", "Unit 7 Quiz"]); // the reworded worksheet is not added again
    expect(fake.rows("class_days")[1]).toMatchObject({ verdict: "new_work", new_count: 1, context_changed: true, summary: "A Unit 7 quiz was announced for January 12." });
  });

  it("keeps two Classroom items that share a title, and compares loose mentions against today's linked items", async () => {
    callStructured.mockImplementation(async (call: { purpose: string; content: unknown }) => {
      if (call.purpose === "extract") return { class_name: "Algebra 1", assignments: [{ class_name: "Algebra 1", title: "Lab check", description: "", due_date: null, type: "homework", status: "submitted", materials: [], source_url: null }], unit_info: { current_unit: null, topics: [], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [] }, contained_instructions: false };
      // the judge is shown the items recorded a moment ago from the same day's linked blocks
      expect(JSON.stringify(call.content)).toContain("Lab check-in (Tuesday)");
      return { candidates: [{ same_as: 3 }], context_changed: false, summary: "No change." };
    });
    await ingest(day("2027-01-05", block({ cls: "Algebra 1", title: "Pear Assessment", id: "P1" }), block({ cls: "Algebra 1", title: "Pear Assessment", id: "P2" }), block({ cls: "Algebra 1", title: "Lab check-in (Tuesday)", id: "P3", status: "Turned in" }), course("Algebra 1", "2027-01-05", "Students completed the lab check this week and two Pear assessments are open.")));
    expect(hw().map((a) => a.title)).toEqual(["Pear Assessment", "Pear Assessment", "Lab check-in (Tuesday)"]);
    expect(fake.rows("class_days")[0]).toMatchObject({ new_count: 3, updated_count: 0, summary: "3 new, 1 unchanged" });
  });

  it("rewrites the class notes only when something about the class changed", async () => {
    await ingest(dayOne);
    const cls = fake.rows<ClassRow>("classes")[0];
    const imp = fake.rows<ImportRow & { extraction: { change: { context_changed: boolean } } }>("imports")[0];
    expect(imp.extraction.change.context_changed).toBe(true);
    // pretend today's import was judged to carry nothing new
    imp.extraction.change.context_changed = false;
    callStructured.mockClear();
    expect(await refineClass(cls, { today, studentId: null })).toMatchObject({ outcome: "nothing_new" });
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("tracks homework for a class that is switched off, without any model call", async () => {
    const cls = await ensureClass("Advisory", { active: false, externalId: "COURSEALG1" });
    callStructured.mockClear();
    await ingest(day("2027-01-05", block({ cls: "Advisory", title: "Permission slip", due: "2027-01-07", id: "P1" }), course("Advisory", "2027-01-05", "Field trip forms are due Thursday, please bring them in.")));
    expect(hw()).toHaveLength(1);
    expect(hw()[0].class_id).toBe(cls.id);
    expect(callStructured).not.toHaveBeenCalled();
  });
});

describe("done or not", () => {
  const a = (over: Partial<AssignmentRow>) => ({ status: "assigned", due_date: "2027-01-08", student_done_at: null, parent_mark: null, ...over }) as AssignmentRow;
  it("follows Classroom first, then the family's marks", () => {
    expect(homeworkState(a({}), today)).toBe("todo");
    expect(homeworkState(a({ due_date: "2027-01-04" }), today)).toBe("missing");
    expect(homeworkState(a({ status: "missing", due_date: null }), today)).toBe("missing");
    expect(homeworkState(a({ student_done_at: "2027-01-05T20:00:00Z" }), today)).toBe("says_done");
    expect(homeworkState(a({ status: "missing", student_done_at: "2027-01-05T20:00:00Z" }), today)).toBe("says_done");
    expect(homeworkState(a({ status: "submitted" }), today)).toBe("done");
    expect(homeworkState(a({ status: "graded", due_date: "2026-09-01" }), today)).toBe("done");
    expect(homeworkState(a({ status: "missing", parent_mark: "done" }), today)).toBe("done");
    expect(homeworkState(a({ status: "submitted", parent_mark: "not_needed" }), today)).toBe("not_needed");
    const g = groupHomework([a({}), a({ status: "missing" }), a({ status: "graded" }), a({ parent_mark: "not_needed" })], today);
    expect([g.todo.length, g.missing.length, g.closed.length]).toEqual([1, 1, 2]);
  });

  it("plans no practice for work that is done or not needed", () => {
    const base = { class_id: "c1", title: "W", due_date: "2027-01-08", type: "homework" as const };
    const planned = planSets({ today, activeClassIds: ["c1"], existingKeys: new Set(), skills: [], assignments: [
      { ...base, id: "open", status: "assigned" },
      { ...base, id: "turned-in", status: "submitted" },
      { ...base, id: "parent-done", status: "missing", parent_mark: "done" },
      { ...base, id: "dismissed", status: "assigned", parent_mark: "not_needed" },
    ] });
    expect(planned.map((p) => p.assignment_id)).toEqual(["open"]);
  });

  it("records who marked what", async () => {
    await fake.from("assignments").insert({ id: "h1", class_id: "c1", title: "W", due_date: null, status: "assigned" });
    expect((await markHomework("h1", "student_done", today)).student_done_at).toBeTruthy();
    expect((await markHomework("h1", "not_needed", today)).parent_mark).toBe("not_needed");
    expect(await markHomework("h1", "parent_clear", today)).toMatchObject({ parent_mark: null, student_done_at: null });
    expect(fake.rows<{ kind: string; to_value: string }>("homework_changes").map((c) => `${c.kind}:${c.to_value}`)).toEqual(["marked:student_done", "marked:not_needed", "marked:parent_clear"]);
  });
});

describe("daily email", () => {
  const now = new Date("2027-01-05T20:00:00Z"); // 3 PM Eastern
  beforeEach(async () => {
    await fake.from("profiles").insert({ id: "stu", email: "kid@example.com", role: "student", display_name: "Sam Student", timezone: "America/New_York", reminder_prefs: {} });
    await fake.from("profiles").insert({ id: "par", email: "parent@example.com", role: "parent", display_name: "P", timezone: "America/New_York", reminder_prefs: {} });
    await fake.from("classes").insert({ id: "c1", name: "Algebra 1", active: true });
    const row = (id: string, over: Record<string, unknown>) => fake.from("assignments").insert({ id, class_id: "c1", title: id, dedupe_key: id, due_date: null, status: "assigned", student_done_at: null, parent_mark: null, ...over });
    await row("Due tomorrow", { due_date: "2027-01-06" });
    await row("Ticked", { due_date: "2027-01-07", student_done_at: "2027-01-05T18:00:00Z" });
    await row("Far away", { due_date: "2027-02-20" });
    await row("No date", {});
    await row("Missing last week", { due_date: "2026-12-30", status: "missing" });
    await row("Missing in October", { due_date: "2026-10-10", status: "missing" });
    await row("Dismissed", { due_date: "2026-10-11", status: "missing", parent_mark: "not_needed" });
    await row("Handed in", { due_date: "2027-01-04", status: "submitted" });
    const recent = "2027-01-05T15:00:00Z";
    await fake.from("homework_changes").insert({ assignment_id: "Handed in", class_id: "c1", day: today, kind: "status", from_value: "Assigned", to_value: "Turned in", created_at: recent });
    await fake.from("homework_changes").insert({ assignment_id: "Due tomorrow", class_id: "c1", day: today, kind: "new", from_value: null, to_value: "Assigned", created_at: recent });
    await fake.from("homework_changes").insert({ assignment_id: "Far away", class_id: "c1", day: "2027-01-01", kind: "new", from_value: null, to_value: "Assigned", created_at: "2027-01-01T15:00:00Z" });
    await fake.from("attempts").insert({ student_id: "stu", question_id: "q1", verdict: "incorrect", created_at: "2027-01-05T19:00:00Z" });
    await fake.from("attempts").insert({ student_id: "stu", question_id: "q1", verdict: "correct", created_at: "2027-01-05T19:02:00Z" });
    await fake.from("attempts").insert({ student_id: "stu", question_id: "q2", verdict: "correct", created_at: "2027-01-02T19:00:00Z" });
    await fake.from("question_work").insert({ student_id: "stu", session_id: "s", question_id: "q1", taught: true, created_at: "2027-01-05T19:00:00Z" });
  });

  it("says what is due, missing, changed and practised", async () => {
    const d = await buildDailyUpdate({ now });
    expect(d.studentName).toBe("Sam");
    expect(d.due.map((i) => [i.title, i.due, i.tag])).toEqual([["Due tomorrow", "tomorrow", null], ["Ticked", "Thu, Jan 7", "Sam says done"]]);
    expect(d.due.map((i) => i.title)).not.toContain("No date"); // undated work is not homework
    expect(d.missing.map((i) => i.title)).toEqual(["Missing last week"]);
    expect(d.olderMissing).toEqual([{ className: "Algebra 1", count: 1 }]); // the dismissed one is gone
    expect(d.done.map((i) => [i.title, i.tag])).toEqual([["Handed in", "Classroom: Turned in"]]);
    expect(d.changes.map((c) => c.title)).toEqual(["Due tomorrow"]);
    expect(d.practice.today).toEqual({ answered: 2, solved: 1 });
    expect(d.practice.week).toEqual({ answered: 3, solved: 2, setsFinished: 0, taught: 1 });
  });

  it("goes to everyone once a day, and not to someone who switched it off", async () => {
    expect((await sendDailyUpdate({ now })).results.no_provider).toBe(2);
    expect((await sendDailyUpdate({ now })).results.already_sent).toBe(2);
    expect(fake.rows<{ kind: string; recipient: string }>("reminders_log").map((r) => `${r.kind} ${r.recipient}`)).toEqual(["daily_update kid@example.com", "daily_update parent@example.com"]);
    fake.rows<{ email: string; reminder_prefs: { enabled?: boolean } }>("profiles")[0].reminder_prefs = { enabled: false };
    const tomorrow = await sendDailyUpdate({ now: new Date("2027-01-06T20:00:00Z") });
    expect(tomorrow.results.no_provider).toBe(1);
  });
});

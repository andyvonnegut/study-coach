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

import { applySnapshot } from "@/lib/classroom/apply";
import { Snapshot, type SnapshotItem } from "@/lib/classroom/snapshot";
import { buildDailyUpdate, sendDailyUpdate } from "@/lib/daily";
import { groupHomework, homeworkState } from "@/lib/homework";
import { markHomework } from "@/lib/homework-marks";
import { createImport, ensureClass } from "@/lib/ingest";
import { mergeClasses } from "@/lib/ingest/merge";
import { planSets } from "@/lib/pipeline/plan";
import { processImport } from "@/lib/pipeline/steps/extract";
import { refineClass } from "@/lib/pipeline/steps/refine";
import type { AssignmentRow, ClassRow, ImportRow } from "@/lib/types";

/** Made-up work throughout. No real names, classes or ids. */
const today = "2027-01-05";
const link = (id: string) => `https://classroom.google.com/u/2/c/COURSEALG1/a/${id}/details`;
/** One item as the JSON front door takes it (POST /api/ingest, or JSON dropped on the Add page). */
const work = (o: { title: string; id?: string; due?: string; status?: string }) => ({ title: o.title, due: o.due ?? null, status: o.status ?? "assigned", description: "Complete the worksheet.", ...(o.id ? { url: link(o.id) } : {}) });

async function process() {
  for (const imp of fake.rows<ImportRow>("imports").filter((i) => i.status === "pending")) await processImport(imp, today);
}
/** A day's structured items for one class, in one import. */
async function drop(className: string, items: ReturnType<typeof work>[], importDate = today) {
  const cls = await ensureClass(className);
  await createImport({ source: "json", classId: cls.id, rawJson: items, importDate });
  await process();
}
/** Free text for one class: the extraction model reads it. */
async function paste(className: string, rawText: string, importDate = today) {
  const cls = await ensureClass(className);
  await createImport({ source: "paste", classId: cls.id, rawText, importDate });
  await process();
}
const hw = () => fake.rows<AssignmentRow>("assignments");
const calls = (purpose: string) => callStructured.mock.calls.filter(([c]) => c.purpose === purpose).length;

beforeEach(() => {
  fake = new FakeDb();
  callStructured.mockReset();
  callStructured.mockImplementation(async (call: { purpose: string }) => {
    if (call.purpose === "extract") return { class_name: null, assignments: [], unit_info: { current_unit: null, topics: [], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [] }, contained_instructions: false };
    if (call.purpose === "changes") return { candidates: [] };
    if (call.purpose === "class-match") return { match: null };
    throw new Error(`unexpected model call: ${call.purpose}`);
  });
  vi.stubEnv("ALLOWED_EMAILS", "kid@example.com:student,parent@example.com:parent");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("GMAIL_USER", "");
  vi.stubEnv("GMAIL_APP_PASSWORD", "");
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
  const dayOne = [work({ title: "Worksheet 1", due: "2027-01-08", id: "A1" }), work({ title: "Worksheet 2", id: "A2", status: "missing" })];
  const unit = { current_unit: null, topics: [], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [] };
  const read = (o: { title: string; due?: string; id?: string; status?: string }) => ({ class_name: "Algebra 1", title: o.title, description: "", due_date: o.due ?? null, type: "homework", status: o.status ?? "assigned", materials: [], source_url: o.id ? link(o.id) : null });

  it("records each item once and logs it as new", async () => {
    await drop("Algebra 1", dayOne);
    expect(hw().map((a) => [a.title, a.status, a.due_date, a.first_seen])).toEqual([["Worksheet 1", "assigned", "2027-01-08", "2027-01-05"], ["Worksheet 2", "missing", null, "2027-01-05"]]);
    expect(fake.rows<{ kind: string }>("homework_changes").map((c) => c.kind)).toEqual(["new", "new"]);
    expect(fake.rows("class_days")[0]).toMatchObject({ day: "2027-01-05", verdict: "new_work", new_count: 2 });
    expect(callStructured).not.toHaveBeenCalled(); // structured items need no model
  });

  it("leaves an item the Classroom collector has on record to the collector", async () => {
    const cls = await ensureClass("Algebra 1", { active: true, externalId: "COURSEALG1" });
    await fake.from("classwork").insert({ class_id: cls.id, external_id: "A2", kind: "assignment", title: "Worksheet 2", materials: [], submitted: [], removed_at: null });
    await drop("Algebra 1", dayOne);
    // Worksheet 2 has no due date: the collector's record says it is not homework, and nothing else adds it back
    expect(hw().map((a) => a.title)).toEqual(["Worksheet 1"]);
    expect(fake.rows<{ kind: string }>("homework_changes").map((c) => c.kind)).toEqual(["new"]);
  });

  it("seeing the same items again adds nothing, logs nothing and calls no model", async () => {
    await drop("Algebra 1", dayOne);
    await drop("Algebra 1", dayOne, "2027-01-06");
    expect(fake.rows("imports")).toHaveLength(1); // identical content is not even stored again
    await drop("Algebra 1", [...dayOne].reverse(), "2027-01-06"); // the same work, sent another way
    expect(fake.rows("imports")).toHaveLength(2);
    expect(hw()).toHaveLength(2);
    expect(hw().map((a) => a.last_seen)).toEqual(["2027-01-06", "2027-01-06"]);
    expect(fake.rows<{ kind: string }>("homework_changes").map((c) => c.kind)).toEqual(["new", "new"]);
    expect(fake.rows("class_days")[1]).toMatchObject({ day: "2027-01-06", new_count: 0, updated_count: 0, unchanged_count: 2 });
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("a status change updates the same row, logs it, and marks it done", async () => {
    await drop("Algebra 1", dayOne);
    await drop("Algebra 1", [dayOne[0], work({ title: "Worksheet 2", id: "A2", status: "submitted" })], "2027-01-06");
    expect(hw()).toHaveLength(2);
    expect(hw()[1]).toMatchObject({ status: "submitted", last_seen: "2027-01-06" });
    expect(homeworkState(hw()[1], "2027-01-06")).toBe("done");
    expect(fake.rows<{ kind: string; from_value: string; to_value: string }>("homework_changes").slice(2)).toMatchObject([{ kind: "status", from_value: "missing", to_value: "submitted" }]);
    expect(fake.rows("class_days")[1]).toMatchObject({ day: "2027-01-06", new_count: 0, updated_count: 1, unchanged_count: 1 });
    expect(calls("extract") + calls("changes")).toBe(0); // links settle identity
  });

  it("a status change read from Classroom keeps Classroom's words, under the class's new name", async () => {
    const item = (over: Partial<SnapshotItem> & { id: string; title: string }): SnapshotItem => ({ kind: "assignment", topic: null, position: 0, description: "Complete the worksheet.", posted_date: "2027-01-04", edited_date: null, due_date: null, status: "Assigned", grade: null, url: link(over.id), materials: [], submitted: [], ...over });
    const snap = (day: string, name: string, items: SnapshotItem[]) => Snapshot.parse({ collector: "apps_script", taken_at: `${day}T15:00:00Z`, courses: [{ id: "COURSEALG1", name, complete: true, items }] });
    const one = item({ id: "700000000001", title: "Worksheet 1", due_date: "2027-01-08" });
    await applySnapshot(snap("2027-01-05", "Algebra 1", [one, item({ id: "700000000002", title: "Worksheet 2", position: 1, due_date: "2027-01-04", status: "Missing" })]), { day: "2027-01-05" });
    expect(hw().map((a) => [a.title, a.status, a.classroom_status])).toEqual([["Worksheet 1", "assigned", "Assigned"], ["Worksheet 2", "missing", "Missing"]]);
    await applySnapshot(snap("2027-01-06", "P2 Algebra 1", [one, item({ id: "700000000002", title: "Worksheet 2", position: 1, due_date: "2027-01-04", status: "Turned in" })]), { day: "2027-01-06" });
    expect(fake.rows("classes")).toHaveLength(1); // renamed class, same course
    expect(hw()).toHaveLength(2);
    expect(hw()[1]).toMatchObject({ status: "submitted", classroom_status: "Turned in", last_seen: "2027-01-06" });
    expect(homeworkState(hw()[1], "2027-01-06")).toBe("done");
    expect(fake.rows<{ kind: string; from_value: string; to_value: string }>("homework_changes").filter((c) => c.kind === "status")).toMatchObject([{ from_value: "Missing", to_value: "Turned in" }]);
    expect(fake.rows<{ day: string }>("class_days").find((d) => d.day === "2027-01-06")).toMatchObject({ new_count: 0, updated_count: 1, unchanged_count: 1 });
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("asks the model about a loose mention, and believes it about what is new", async () => {
    await drop("Algebra 1", dayOne);
    callStructured.mockClear();
    callStructured.mockImplementation(async (call: { purpose: string }) => {
      if (call.purpose === "extract") return { class_name: "Algebra 1", assignments: [read({ title: "Worksheet One (packet)", due: "2027-01-08" }), { ...read({ title: "Unit 7 Quiz", due: "2027-01-12" }), type: "quiz" }], unit_info: { ...unit, current_unit: "Unit 7" }, contained_instructions: false };
      return { candidates: [{ same_as: 1 }, { same_as: null }] };
    });
    await paste("Algebra 1", "Quiz on Unit 7 next Tuesday. Finish the worksheet packet.", "2027-01-06");
    expect(calls("changes")).toBe(1);
    expect(hw().map((a) => a.title)).toEqual(["Worksheet 1", "Worksheet 2", "Unit 7 Quiz"]); // the reworded worksheet is not added again
    expect(fake.rows("class_days")[1]).toMatchObject({ verdict: "new_work", new_count: 1, unchanged_count: 1, context_changed: true });
  });

  it("keeps two Classroom items that share a title", async () => {
    await drop("Algebra 1", [work({ title: "Pear Assessment", id: "P1" }), work({ title: "Pear Assessment", id: "P2" })]);
    expect(hw().map((a) => [a.title, a.source_url])).toEqual([["Pear Assessment", link("P1")], ["Pear Assessment", link("P2")]]);
    expect(fake.rows("class_days")[0]).toMatchObject({ new_count: 2, updated_count: 0 });
  });

  it("compares a loose mention against the linked items read in the same import", async () => {
    await drop("Algebra 1", [work({ title: "Worksheet 1", due: "2027-01-08", id: "A1" })]);
    callStructured.mockImplementation(async (call: { purpose: string; content: unknown }) => {
      if (call.purpose === "extract") return { class_name: "Algebra 1", assignments: [read({ title: "Lab check-in (Tuesday)", id: "P3", status: "submitted" }), read({ title: "Lab check", status: "submitted" })], unit_info: unit, contained_instructions: false };
      // the judge is shown the item recorded a moment ago from the same text
      expect(JSON.stringify(call.content)).toContain("Lab check-in (Tuesday)");
      return { candidates: [{ same_as: 2 }] };
    });
    await paste("Algebra 1", "Students completed the lab check this week.", "2027-01-06");
    expect(hw().map((a) => a.title)).toEqual(["Worksheet 1", "Lab check-in (Tuesday)"]);
    expect(fake.rows("class_days")[1]).toMatchObject({ new_count: 1, updated_count: 0, summary: "1 new, 1 unchanged" });
  });

  it("rewrites the class notes only when something about the class changed", async () => {
    await drop("Algebra 1", dayOne);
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
    const cls = await ensureClass("Advisory", { active: false });
    callStructured.mockClear();
    await drop("Advisory", [work({ title: "Permission slip", due: "2027-01-07", id: "P1" })]);
    await paste("Advisory", "Field trip forms are due Thursday, please bring them in.");
    expect(hw()).toHaveLength(1);
    expect(hw()[0].class_id).toBe(cls.id);
    expect(fake.rows<ImportRow>("imports").map((i) => i.status)).toEqual(["processed", "processed"]);
    expect(callStructured).not.toHaveBeenCalled();
  });
});

describe("done or not", () => {
  const a = (over: Partial<AssignmentRow>) => ({ status: "assigned", due_date: "2027-01-08", student_done_at: null, parent_mark: null, ...over }) as AssignmentRow;
  it("follows Classroom first, then the family's marks", () => {
    expect(homeworkState(a({}), today)).toBe("todo");
    expect(homeworkState(a({ due_date: "2027-01-04" }), today)).toBe("missing");
    expect(homeworkState(a({ status: "missing", due_date: null }), today)).toBe("missing");
    // a tick the student left in the app before it was retired changes nothing
    expect(homeworkState(a({ student_done_at: "2027-01-05T20:00:00Z" }), today)).toBe("todo");
    expect(homeworkState(a({ status: "missing", student_done_at: "2027-01-05T20:00:00Z" }), today)).toBe("missing");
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

  it("records what a parent marked and lets it be undone", async () => {
    await fake.from("assignments").insert({ id: "h1", class_id: "c1", title: "W", due_date: null, status: "assigned" });
    expect(await markHomework("h1", "not_needed", today)).toMatchObject({ parent_mark: "not_needed" });
    expect(await markHomework("h1", "parent_done", today)).toMatchObject({ parent_mark: "done" });
    expect(await markHomework("h1", "parent_undo", today)).toMatchObject({ parent_mark: null });
    expect(fake.rows<{ kind: string; to_value: string }>("homework_changes").map((c) => `${c.kind}:${c.to_value}`)).toEqual(["marked:not_needed", "marked:parent_done", "marked:parent_undo"]);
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
    // "Ticked" carries a tick from the app: it is due like any other work
    expect(d.due.map((i) => [i.title, i.due, i.tag])).toEqual([["Due tomorrow", "tomorrow", null], ["Ticked", "Thu, Jan 7", null]]);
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

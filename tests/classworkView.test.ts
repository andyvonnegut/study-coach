import { describe, expect, it } from "vitest";
import { assignmentsTab, attachmentHref, changeText, classDays, dayOf, lessonsTab, news, newLabel, newSince, tabOf } from "@/lib/classroom/view";
import type { ClassworkChangeRow, ClassworkRow } from "@/lib/types";

/** Made-up rows. */
const row = (o: Partial<ClassworkRow> & { id: string }): ClassworkRow => ({
  class_id: "c1", external_id: o.id, kind: "assignment", topic: null, position: 0, title: `Item ${o.id}`, description: "", posted_date: null, edited_date: null, due_date: null, classroom_status: null, grade: null,
  materials: [], submitted: [], source_url: null, category: "assignment", category_locked: false, optional: false, points: null, removed_at: null, source_updated_at: null,
  first_seen: "2027-01-04", last_seen: "2027-01-20", created_at: "", updated_at: "", ...o,
});
const change = (o: Partial<ClassworkChangeRow> & { classwork_id: string; kind: ClassworkChangeRow["kind"] }): ClassworkChangeRow => ({
  id: `${o.classwork_id}-${o.kind}-${o.created_at ?? ""}`, class_id: "c1", day: "2027-01-20", from_value: null, to_value: null, created_at: "2027-01-20T15:00:00.000Z", ...o,
});

describe("tabs", () => {
  it("falls back to Assignments for anything it does not know", () => {
    expect(tabOf(undefined)).toBe("assignments");
    expect(tabOf("lessons")).toBe("lessons");
    expect(tabOf("days")).toBe("days");
    expect(tabOf("nonsense")).toBe("assignments");
  });

  it("puts work to hand in and tests on Assignments, the rest on Lessons", () => {
    const rows = [
      row({ id: "hw", category: "assignment", topic: "Unit 2", due_date: "2027-01-15" }),
      row({ id: "quiz", category: "assessment", topic: "Unit 2", due_date: "2027-01-18" }),
      row({ id: "notes", category: "lesson", topic: "Unit 2", posted_date: "2027-01-12" }),
      row({ id: "game", category: "practice", topic: "Unit 2", posted_date: "2027-01-13" }),
      row({ id: "syllabus", category: "resource", topic: "Start here", posted_date: "2026-09-02" }),
    ];
    expect(assignmentsTab(rows).flatMap((g) => g.items.map((i) => i.id))).toEqual(["quiz", "hw"]);
    expect(lessonsTab(rows).map((g) => [g.topic, g.items.map((i) => i.id)])).toEqual([["Unit 2", ["game", "notes"]], ["Start here", ["syllabus"]]]);
  });

  it("lists the unit with the most recent item first, and keeps items with no unit together", () => {
    const rows = [
      row({ id: "old", topic: "Unit 1", due_date: "2026-10-01" }),
      row({ id: "loose", topic: null, posted_date: "2027-01-02" }),
      row({ id: "new", topic: "Unit 3", due_date: "2027-01-19" }),
      row({ id: "older", topic: "Unit 1", due_date: "2026-09-20" }),
    ];
    const groups = assignmentsTab(rows);
    expect(groups.map((g) => g.topic)).toEqual(["Unit 3", null, "Unit 1"]);
    expect(groups[2].items.map((i) => i.id)).toEqual(["old", "older"]);
    expect(groups[2].latest).toBe("2026-10-01");
  });
});

describe("class days", () => {
  it("uses the posted day, then the edited day, then the day it was first read", () => {
    expect(dayOf(row({ id: "a", posted_date: "2027-01-05", edited_date: "2027-01-07" }))).toBe("2027-01-05");
    expect(dayOf(row({ id: "b", edited_date: "2027-01-07" }))).toBe("2027-01-07");
    expect(dayOf(row({ id: "c", first_seen: "2027-01-09" }))).toBe("2027-01-09");
  });

  it("groups by day, newest first, and splits off what is older than the window", () => {
    const rows = [
      row({ id: "a", posted_date: "2027-01-19", position: 2 }),
      row({ id: "b", posted_date: "2027-01-19", position: 1 }),
      row({ id: "c", posted_date: "2027-01-12" }),
      row({ id: "d", posted_date: "2026-11-03" }),
    ];
    const { recent, earlier } = classDays(rows, "2027-01-20");
    expect(recent.map((d) => [d.day, d.items.map((i) => i.id)])).toEqual([["2027-01-19", ["b", "a"]], ["2027-01-12", ["c"]]]);
    expect(earlier.map((d) => d.day)).toEqual(["2026-11-03"]);
  });
});

describe("what is new", () => {
  const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c", first_seen: "2027-01-19" })];

  it("counts changes logged after the parent last marked everything seen", () => {
    const changes = [
      change({ classwork_id: "a", kind: "status", created_at: "2027-01-18T15:00:00.000Z" }),
      change({ classwork_id: "b", kind: "grade", created_at: "2027-01-20T15:00:00.000Z" }),
      change({ classwork_id: "b", kind: "status", created_at: "2027-01-20T15:00:00.000Z" }),
    ];
    const fresh = newSince(rows, changes, "2027-01-19T12:00:00.000Z", "2027-01-20");
    expect([...fresh.keys()]).toEqual(["b"]);
    expect(fresh.get("b")).toEqual(["grade", "status"]);
  });

  it("counts an item first read on a later day even when no change was logged for it", () => {
    const fresh = newSince(rows, [], "2027-01-10T12:00:00.000Z", "2027-01-20");
    expect([...fresh.entries()]).toEqual([["c", ["new"]]]);
  });

  it("shows only the last two weeks of changes to someone who never marked anything seen", () => {
    const changes = [
      change({ classwork_id: "a", kind: "new", created_at: "2026-12-01T15:00:00.000Z" }),
      change({ classwork_id: "b", kind: "due", created_at: "2027-01-15T15:00:00.000Z" }),
    ];
    const fresh = newSince(rows, changes, null, "2027-01-20");
    expect([...fresh.keys()]).toEqual(["b"]); // and not "c": the first load is not news
  });

  it("labels the badge by what happened", () => {
    expect(newLabel(["status", "new"])).toBe("New");
    expect(newLabel(["grade"])).toBe("Graded");
    expect(newLabel(["due"])).toBe("Due date changed");
    expect(newLabel(["removed", "status"])).toBe("Removed");
  });
});

describe("news for the Overview", () => {
  it("words each kind of change plainly", () => {
    expect(changeText({ kind: "new", from_value: null, to_value: null })).toBe("new");
    expect(changeText({ kind: "due", from_value: null, to_value: "2027-01-22" })).toBe("now due Fri, Jan 22");
    expect(changeText({ kind: "due", from_value: "2027-01-20", to_value: "2027-01-22" })).toBe("due date moved to Fri, Jan 22");
    expect(changeText({ kind: "due", from_value: "2027-01-20", to_value: null })).toBe("due date taken off");
    expect(changeText({ kind: "status", from_value: "Assigned", to_value: "Missing" })).toBe("now Missing");
    expect(changeText({ kind: "grade", from_value: null, to_value: "18/20" })).toBe("graded: 18/20");
    expect(changeText({ kind: "removed", from_value: null, to_value: null })).toBe("taken down by the teacher");
  });

  it("keeps the latest change of each kind, leaves out edits, and says only 'new' for a new item", () => {
    const rows = [row({ id: "a", title: "Chapter 4 questions" }), row({ id: "b", title: "Lab report" })];
    const changes = [
      change({ classwork_id: "a", kind: "new", created_at: "2027-01-19T15:00:00.000Z" }),
      change({ classwork_id: "a", kind: "status", to_value: "Assigned", created_at: "2027-01-19T15:00:01.000Z" }),
      change({ classwork_id: "b", kind: "status", to_value: "Turned in", created_at: "2027-01-18T15:00:00.000Z" }),
      change({ classwork_id: "b", kind: "status", to_value: "Graded", created_at: "2027-01-20T15:00:00.000Z" }),
      change({ classwork_id: "b", kind: "edited", created_at: "2027-01-20T16:00:00.000Z" }),
      change({ classwork_id: "gone", kind: "new", created_at: "2027-01-20T17:00:00.000Z" }),
    ];
    expect(news(changes, rows).map((n) => `${n.title}: ${n.text}`)).toEqual(["Lab report: now Graded", "Chapter 4 questions: new"]);
  });
});

describe("attachments", () => {
  it("opens the stored copy when there is one, else the original link", () => {
    const copies = [{ id: "f1", url: "https://drive.google.com/file/d/FILE1/view" }];
    expect(attachmentHref({ title: "Notes.pdf", kind: "PDF", url: "https://drive.google.com/file/d/FILE1/view" }, copies, "/api/parent/classwork/file")).toEqual({ href: "/api/parent/classwork/file/f1", stored: true, copyId: "f1" });
    expect(attachmentHref({ title: "Game", kind: "Link", url: "https://example.com/game" }, copies, "/api/student/classwork/file")).toEqual({ href: "https://example.com/game", stored: false, copyId: null });
  });
});

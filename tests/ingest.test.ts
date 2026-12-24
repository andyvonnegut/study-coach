import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({
  db: () => fake,
  BUCKET: "uploads",
  must: <T,>(r: { data: T | null; error: { message: string } | null }, what = "query") => {
    if (r.error) throw new Error(`${what}: ${r.error.message}`);
    return r.data as T;
  },
}));

import { createImport, ensureClass } from "@/lib/ingest";
import { upsertAssignments } from "@/lib/ingest/assignments";
import { dedupeKey, matchExisting, normTitle, type Existing } from "@/lib/ingest/dedupe";
import { assignmentFromBlock, importsFromArchive, parseArchive } from "@/lib/ingest/sources/gdoc";
import { parseIcs } from "@/lib/ingest/sources/ics";
import { parseCsv, sheetRowsToItems } from "@/lib/ingest/sources/sheet";
import type { ExtractedAssignment } from "@/lib/schemas";

const archive = readFileSync("tests/fixtures/archive.txt", "utf8");

const item = (over: Partial<ExtractedAssignment> = {}): ExtractedAssignment => ({
  class_name: "Algebra 1", title: "Lesson 5.3 Practice", description: "Problems 1-20", due_date: "2027-01-08",
  type: "homework", status: "assigned", materials: [], source_url: null, ...over,
});

beforeEach(() => {
  fake = new FakeDb();
});

describe("assignment dedupe key", () => {
  it("ignores case, punctuation and dash style in titles", () => {
    expect(normTitle("Lesson 5.3 Practice – Two-Step Inequalities!")).toBe(normTitle("lesson 5.3 practice - two step inequalities"));
  });
  it("uses the Classroom link as identity when there is one, across account prefixes", () => {
    const a = dedupeKey({ class_id: "c", title: "A", due_date: null, source_url: "https://classroom.google.com/u/2/c/XX/a/YY/details" });
    const b = dedupeKey({ class_id: "c", title: "Renamed", due_date: "2027-01-08", source_url: "https://classroom.google.com/c/XX/a/YY/details?x=1" });
    expect(a).toBe(b);
  });
  it("does not treat a shared class document link as identity", () => {
    const a = dedupeKey({ class_id: "c", title: "A", due_date: null, source_url: "https://docs.google.com/document/d/1/edit" });
    const b = dedupeKey({ class_id: "c", title: "B", due_date: null, source_url: "https://docs.google.com/document/d/1/edit" });
    expect(a).not.toBe(b);
  });
  it("matches when the due date arrives later, but keeps same-title work on different dates apart", () => {
    const existing: Existing[] = [{ id: "1", class_id: "c", title: "Weekly Homework", due_date: null, source_url: null, dedupe_key: "c|weekly homework|nodate" }];
    expect(matchExisting(existing, { class_id: "c", title: "weekly homework", due_date: "2027-01-08", source_url: null })?.id).toBe("1");
    existing[0].due_date = "2027-01-08";
    existing[0].dedupe_key = "c|weekly homework|2027-01-08";
    expect(matchExisting(existing, { class_id: "c", title: "Weekly Homework", due_date: "2027-01-15", source_url: null })).toBeNull();
    expect(matchExisting(existing, { class_id: "other", title: "Weekly Homework", due_date: "2027-01-08", source_url: null })).toBeNull();
  });
});

describe("assignment upsert", () => {
  it("re-importing the same assignment updates it instead of duplicating it", async () => {
    const cls = await ensureClass("Algebra 1");
    const first = await upsertAssignments(cls.id, [item()], "import-1");
    expect(first.created).toBe(1);
    const second = await upsertAssignments(cls.id, [item({ title: "lesson 5.3 practice", description: "Problems 1-20, show work", status: "missing" })], "import-2");
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    const rows = fake.rows<{ description: string; status: string; source_import_ids: string[] }>("assignments");
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe("Problems 1-20, show work");
    expect(rows[0].status).toBe("missing");
    expect(rows[0].source_import_ids).toEqual(["import-1", "import-2"]);
  });
  it("keeps the parent's corrections when the source is imported again", async () => {
    const cls = await ensureClass("Algebra 1");
    const { rows } = await upsertAssignments(cls.id, [item()], "import-1");
    await fake.from("assignments").update({ title: "Fixed by parent", parent_edited: true }).eq("id", rows[0].id);
    await upsertAssignments(cls.id, [item({ description: "new text" })], "import-2");
    const after = fake.rows<{ title: string }>("assignments");
    expect(after).toHaveLength(1);
    expect(after[0].title).toBe("Fixed by parent");
  });
  it("drops an invalid date rather than storing it", async () => {
    const cls = await ensureClass("Algebra 1");
    await upsertAssignments(cls.id, [item({ due_date: "next Friday" })], "i");
    expect(fake.rows<{ due_date: string | null }>("assignments")[0].due_date).toBeNull();
  });
});

describe("raw imports", () => {
  it("stores identical content once", async () => {
    const a = await createImport({ source: "paste", rawText: "Algebra homework due Friday" });
    const b = await createImport({ source: "paste", rawText: "Algebra homework due Friday" });
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(b.row.id).toBe(a.row.id);
    expect(fake.rows("imports")).toHaveLength(1);
  });
});

describe("Google Doc archive parser", () => {
  it("splits days and blocks, keeping multi-line bodies intact", () => {
    const days = parseArchive(archive);
    expect(days.map((d) => d.date)).toEqual(["2027-01-05", "2027-01-06"]);
    const asg = days[0].blocks.find((b) => b.type === "ASSIGNMENT")!;
    expect(asg.fields.class).toBe("Algebra 1");
    expect(asg.fields.due).toBe("2027-01-08");
    expect(asg.body).toContain("Complete problems 1–20");
    expect(asg.body).toContain("Monday: bring your notebook"); // "key: value"-looking lines stay in the body
    expect(asg.fields.monday).toBeUndefined();
  });
  it("maps ASSIGNMENT blocks without a model", () => {
    const blocks = parseArchive(archive).flatMap((d) => d.blocks).filter((b) => b.type === "ASSIGNMENT");
    const [hw, lab] = blocks.map((b) => assignmentFromBlock(b)!);
    expect(hw).toMatchObject({ class_name: "Algebra 1", due_date: "2027-01-08", type: "homework", status: "assigned" });
    expect(hw.description).toContain("Unit 5: Inequalities");
    expect(lab).toMatchObject({ class_name: "Science", type: "project", status: "missing", description: "" });
  });
  it("makes one import per day and class, and an unchanged block on a later day hashes the same", () => {
    const imports = importsFromArchive(archive);
    expect(imports.map((i) => `${i.importDate} ${i.className}`)).toEqual([
      "2027-01-05 Algebra 1", "2027-01-05 Chess Club", "2027-01-06 Chess Club", "2027-01-06 Science",
    ]);
    const chess = imports.filter((i) => i.className === "Chess Club");
    expect(chess[0].hashOf).toBe(chess[1].hashOf);
    expect(imports[0].meta).toEqual({ teacher: "Rivera", topic: "Inequalities", hasWork: true, courseId: "AAAAAAAAAAAA" });
    expect(chess[0].meta).toEqual({ teacher: null, topic: null, hasWork: false, courseId: null });
  });
});

describe("sheet and calendar sources", () => {
  it("reads CSV with quotes and maps header aliases", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
    const items = sheetRowsToItems("Class,Assignment,Due Date,Details\nAlgebra 1,Quiz 5,1/8/2027,\"Sections 5.1, 5.2\"\n,,,\n");
    expect(items).toEqual([{ class: "Algebra 1", title: "Quiz 5", due: "1/8/2027", description: "Sections 5.1, 5.2" }]);
  });
  it("reads due dates from an ICS feed", () => {
    const ics = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Algebra 1\r\nBEGIN:VEVENT\r\nSUMMARY:Assignment: Lesson 5.3\r\n Practice\r\nDTSTART;VALUE=DATE:20270108\r\nDESCRIPTION:Problems 1-20\\, odd\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    const parsed = parseIcs(ics);
    expect(parsed.calendarName).toBe("Algebra 1");
    expect(parsed.events).toEqual([{ summary: "Assignment: Lesson 5.3Practice", description: "Problems 1-20, odd", date: "2027-01-08", url: null }]);
  });
});

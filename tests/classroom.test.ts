import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));
vi.mock("@/lib/llm", () => ({ callStructured: vi.fn(), streamWithTool: vi.fn(), modelFor: (tier: string) => `mock-${tier}`, getLlmStatus: async () => null, spentThisMonthUsd: async () => 0 }));

import { applySnapshot, recordFailedRun } from "@/lib/classroom/apply";
import { categorize, isHomework } from "@/lib/classroom/category";
import { linkedItem, planCleanup, SEED_PLAN_KEY, withoutSample } from "@/lib/classroom/cleanup";
import { alertIfStale, classroomFreshness } from "@/lib/classroom/fresh";
import { describeFiles, FILES_PER_REVIEW, pickForReview } from "@/lib/classroom/review";
import { courseKey, itemKey, Snapshot, type SnapshotItem } from "@/lib/classroom/snapshot";
import { itemsOnRecord, syncHomework } from "@/lib/classroom/sync";
import { buildDailyUpdate } from "@/lib/daily";
import { homeworkState } from "@/lib/homework";
import { sha256 } from "@/lib/ingest/hash";
import { classworkFromScrape, upsertClasswork, withWork, type ClassworkInput } from "@/lib/ingest/classwork";
import type { AssignmentRow, ClassRow, ClassworkChangeRow, ClassworkFileRow, ClassworkRow, ContextDoc, ImportRow } from "@/lib/types";

/** Made-up coursework throughout. No real names, classes or ids. */
const DAY = "2027-01-13";
const COURSE = "700000000100"; // the API's number; links carry it in base64

const item = (over: Partial<SnapshotItem> & { id: string; title: string }): SnapshotItem => ({
  kind: "assignment",
  topic: "Unit 5",
  position: 0,
  description: "",
  posted_date: "2027-01-11",
  edited_date: null,
  due_date: null,
  status: "Assigned",
  grade: null,
  url: `https://classroom.google.com/c/${courseKey(COURSE)}/a/${Buffer.from(over.id).toString("base64").replace(/=+$/, "")}/details`,
  materials: [],
  submitted: [],
  ...over,
});
const worksheet = item({ id: "700000000001", title: "Lesson 5.3 worksheet", due_date: "2027-01-15" });
const notes = item({ id: "700000000002", title: "5.3 notes", position: 1, materials: [{ title: "board.jpg", kind: "Image", url: "https://drive.google.com/file/d/FILE1/view" }] });
const slides = item({ id: "700000000003", title: "Lesson 5.3 slides", kind: "material", position: 2, status: null });
const snap = (items: SnapshotItem[], over: Partial<{ complete: boolean; collector: "apps_script" | "browser" }> = {}) =>
  Snapshot.parse({ collector: over.collector ?? "apps_script", taken_at: `${DAY}T15:00:00Z`, courses: [{ id: COURSE, name: "Algebra 1", teacher: "Pat Lee", complete: over.complete ?? true, items }] });

const rows = () => fake.rows<ClassworkRow>("classwork");
const homework = () => fake.rows<AssignmentRow>("assignments");
const changes = () => fake.rows<ClassworkChangeRow>("classwork_changes").map((c) => [rows().find((r) => r.id === c.classwork_id)?.title, c.kind, c.to_value]);

beforeEach(() => {
  fake = new FakeDb();
});

describe("snapshot format", () => {
  it("keeps a local deadline through old collector reads but clears it on reschedule", async () => {
    await applySnapshot(snap([{ ...worksheet, due_time: "17:30" }]), { day: DAY });
    expect(rows()[0].due_time).toBe("17:30");
    await applySnapshot(snap([worksheet]), { day: DAY });
    expect(rows()[0].due_time).toBe("17:30");
    await applySnapshot(snap([{ ...worksheet, due_date: "2027-01-16" }]), { day: DAY });
    expect(rows()[0].due_time).toBeNull();
    expect(() => snap([{ ...worksheet, due_time: "25:00" }])).toThrow();
  });

  it("accepts what a collector sends and refuses what is not that", () => {
    expect(snap([worksheet]).courses[0].items).toHaveLength(1);
    expect(Snapshot.safeParse({ collector: "apps_script", taken_at: DAY, courses: [] }).success).toBe(false);
    expect(Snapshot.safeParse({ collector: "someone", taken_at: DAY, courses: [{ id: COURSE, name: "A", complete: true, items: [] }] }).success).toBe(false);
    expect(Snapshot.safeParse({ collector: "browser", taken_at: DAY, courses: [{ id: COURSE, name: "A", complete: true, items: [{ ...worksheet, title: "" }] }] }).success).toBe(false);
    expect(Snapshot.safeParse({ collector: "browser", taken_at: DAY, courses: [{ id: COURSE, name: "A", complete: true, items: [{ ...worksheet, due_date: "Jan 15" }] }] }).success).toBe(false);
  });

  it("keeps one identity for an id written as a number or as it appears in a link", () => {
    const inLink = Buffer.from("700000000001").toString("base64");
    expect(itemKey(inLink)).toBe("700000000001");
    expect(itemKey("700000000001")).toBe("700000000001");
    expect(courseKey(COURSE)).toBe(courseKey(Buffer.from(COURSE).toString("base64")));
  });
});

describe("categories", () => {
  const cat = (title: string, over: Partial<Parameters<typeof categorize>[0]> = {}) => categorize({ kind: "assignment", title, topic: null, due_date: null, materials: [], ...over }).category;
  it("sorts items by rule", () => {
    expect(cat("Unit 5 Test")).toBe("assessment");
    expect(cat("Chapter 3 quiz retake")).toBe("assessment");
    expect(cat("5.3 notes")).toBe("lesson");
    expect(cat("Day 4")).toBe("lesson");
    expect(cat("12/9", { materials: [{ title: "a.jpg", kind: "Image", url: "u" }] })).toBe("lesson"); // only photos of the board
    expect(cat("Fractions Blooket")).toBe("practice");
    expect(cat("Field trip permission slip")).toBe("resource");
    expect(cat("Lab report")).toBe("assignment");
    expect(cat("5.3 notes", { due_date: "2027-01-15" })).toBe("assignment"); // a due date makes it work to hand in
    expect(cat("Lesson 5.3 slides", { kind: "material" })).toBe("lesson");
    expect(cat("Review game", { kind: "material" })).toBe("practice");
    expect(cat("Class syllabus", { kind: "material" })).toBe("resource");
    expect(categorize({ kind: "assignment", title: "Optional challenge", topic: null, due_date: null, materials: [] }).optional).toBe(true);
  });

  it("calls it homework when it has a due date or Classroom says it is missing", () => {
    expect(isHomework({ kind: "assignment", due_date: "2027-01-15", classroom_status: "Assigned" })).toBe(true);
    expect(isHomework({ kind: "assignment", due_date: null, classroom_status: "Missing" })).toBe(true);
    expect(isHomework({ kind: "assignment", due_date: null, classroom_status: "Assigned" })).toBe(false);
    expect(isHomework({ kind: "material", due_date: "2027-01-15", classroom_status: null })).toBe(false);
    expect(isHomework({ kind: "assignment", due_date: "2027-01-15", classroom_status: "Assigned", removed_at: "2027-01-14T00:00:00Z" })).toBe(false);
  });
});

describe("taking a snapshot in", () => {
  it("makes the class, the classwork, the homework and the lesson text on the first load, and calls none of it news", async () => {
    const r = await applySnapshot(snap([worksheet, notes, slides]), { day: DAY });
    expect(r).toMatchObject({ created: 3, updated: 0, problems: [], newImports: 1, homeworkChanged: true });
    const cls = fake.rows<ClassRow>("classes")[0];
    expect(cls).toMatchObject({ name: "Algebra 1", teacher: "Pat Lee", external_id: courseKey(COURSE), active: true });
    expect(rows().map((x) => [x.title, x.category])).toEqual([["Lesson 5.3 worksheet", "assignment"], ["5.3 notes", "lesson"], ["Lesson 5.3 slides", "lesson"]]);
    expect(changes()).toEqual([]); // the starting point
    // only the dated item is homework, and it knows which classwork item it is
    expect(homework().map((a) => [a.title, a.due_date, a.classwork_id])).toEqual([["Lesson 5.3 worksheet", "2027-01-15", rows()[0].id]]);
    const imp = fake.rows<ImportRow>("imports")[0];
    expect(imp).toMatchObject({ source: "classroom", class_id: cls.id, status: "pending" });
    expect(imp.raw_text).toContain("[Lesson] 5.3 notes");
    expect(imp.raw_text).toContain("attached: board.jpg");
    expect(fake.rows("classroom_runs")).toMatchObject([{ collector: "apps_script", ok: true, courses: 1, items: 3, created: 3 }]);
  });

  it("changes nothing when the same snapshot comes again", async () => {
    await applySnapshot(snap([worksheet, notes, slides]), { day: DAY });
    const again = await applySnapshot(snap([worksheet, notes, slides]), { day: DAY });
    expect(again).toMatchObject({ created: 0, updated: 0, newImports: 0, homeworkChanged: false });
    expect(rows()).toHaveLength(3);
    expect(homework()).toHaveLength(1);
    expect(fake.rows("imports")).toHaveLength(1);
    expect(changes()).toEqual([]);
  });

  it("logs what is new, graded, re-dated and taken down afterwards", async () => {
    await applySnapshot(snap([worksheet, notes, slides]), { day: DAY });
    const review = item({ id: "700000000004", title: "Unit 5 review", position: 3 });
    const next = await applySnapshot(snap([{ ...worksheet, status: "Graded", grade: "18/20" }, { ...notes, due_date: "2027-01-20" }, review]), { day: "2027-01-14" });
    expect(next).toMatchObject({ created: 1, updated: 2 });
    expect(changes()).toEqual(
      expect.arrayContaining([
        ["Lesson 5.3 worksheet", "status", "Graded"],
        ["Lesson 5.3 worksheet", "grade", "18/20"],
        ["5.3 notes", "due", "2027-01-20"],
        ["Unit 5 review", "new", "Assigned"],
        ["Lesson 5.3 slides", "removed", null],
      ]),
    );
    expect(rows().find((x) => x.title === "Lesson 5.3 slides")?.removed_at).toBeTruthy();
    // the notes got a due date, so they are homework now
    expect(homework().map((a) => a.title).sort()).toEqual(["5.3 notes", "Lesson 5.3 worksheet"]);
    expect(homework().find((a) => a.title === "Lesson 5.3 worksheet")?.status).toBe("graded");
  });

  it("removes nothing when the page was not read to the end, or shrank by a quarter", async () => {
    const many = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => item({ id: `70000000010${n}`, title: `Item ${n}`, position: n }));
    await applySnapshot(snap(many), { day: DAY });
    const partial = await applySnapshot(snap(many.slice(0, 7), { complete: false }), { day: "2027-01-14" });
    expect(partial.problems.join(" ")).toContain("not read to the end");
    const shrunk = await applySnapshot(snap(many.slice(0, 5)), { day: "2027-01-14" });
    expect(shrunk.problems.join(" ")).toContain("only 5 of 8");
    expect(rows().filter((x) => x.removed_at)).toHaveLength(0);
    // one item gone from a complete page is a teacher taking it down
    await applySnapshot(snap(many.slice(0, 7)), { day: "2027-01-15" });
    expect(rows().filter((x) => x.removed_at).map((x) => x.title)).toEqual(["Item 8"]);
  });

  it("stops owing homework the teacher took down", async () => {
    await applySnapshot(snap([worksheet, notes, slides, item({ id: "700000000005", title: "Extra", position: 4 })]), { day: DAY });
    await applySnapshot(snap([notes, slides, item({ id: "700000000005", title: "Extra", position: 4 })]), { day: "2027-01-14" });
    expect(homework()[0]).toMatchObject({ title: "Lesson 5.3 worksheet", parent_mark: "not_needed" });
    expect(fake.rows("homework_changes").at(-1)).toMatchObject({ kind: "marked", to_value: "removed" });
  });

  it("does not call a different collector's wording an edit", async () => {
    await applySnapshot(snap([{ ...worksheet, description: "Problems 1 to 20." }]), { day: DAY });
    await applySnapshot(snap([{ ...worksheet, description: "Problems 1-20, show your work." }], { collector: "browser" }), { day: "2027-01-14" });
    expect(changes()).toEqual([]);
    fake.rows<{ received_at: string }>("classroom_runs")[1].received_at = "2027-01-14T18:00:00Z"; // the later run
    await applySnapshot(snap([{ ...worksheet, description: "Problems 1-30." }], { collector: "browser" }), { day: "2027-01-15" });
    expect(changes()).toEqual([["Lesson 5.3 worksheet", "edited", null]]);
  });

  it("fills in history silently when asked", async () => {
    const cls = { id: "c1" };
    const input = (i: SnapshotItem): ClassworkInput => ({ external_id: i.id, kind: i.kind, topic: i.topic, position: i.position, title: i.title, description: "", posted_date: i.posted_date, edited_date: null, due_date: i.due_date, classroom_status: i.status, grade: i.grade, points: null, materials: [], submitted: [], source_url: null, source_updated_at: null, category: "assignment", optional: false, partial: false });
    await upsertClasswork(cls.id, [input(worksheet)], DAY);
    const r = await upsertClasswork(cls.id, [input({ ...worksheet, status: "Graded", grade: "9/10" }), input(notes)], "2027-01-14", { silent: true });
    expect(r).toMatchObject({ created: 1, updated: 1, changes: [] });
    expect(fake.rows("classwork_changes")).toHaveLength(0);
  });
});

describe("announcements on the Stream tab", () => {
  const post = {
    id: "700000000900",
    pos: 3,
    head: ["Announcement"],
    posted: "Posted Jan 12 (Edited Jan 13)",
    status: [],
    links: [
      { label: "Attachment: Image: Jan 12, 2027 at 2:05 PM.jpg", url: "https://drive.google.com/file/d/NOTES1/view?usp=drive_web&authuser=2" },
      { label: "Attachment: Image: Jan 12, 2027 at 2:05 PM.jpg", url: "https://drive.google.com/file/d/NOTES1/view?usp=drive_web&authuser=2" },
    ],
    text: ["Hello class.", "Today you will finish the 5.3 notes. My completed notes are below. Homework: page 212, 2-20 even.", "Jan 12, 2027 at 2:05 PM.jpg", "Image", "Add class comment"],
  };

  it("become items of their own: the words the teacher wrote, without the attachment cards", () => {
    const row = classworkFromScrape(post, "https://classroom.google.com/u/2/w/COURSE1/t/all", DAY)!;
    expect(row).toMatchObject({ kind: "announcement", topic: "Announcements", category: "lesson", posted_date: "2027-01-12", edited_date: "2027-01-13", due_date: null, source_url: "https://classroom.google.com/u/2/c/COURSE1" });
    expect(row.description).toBe("Hello class.\nToday you will finish the 5.3 notes. My completed notes are below. Homework: page 212, 2-20 even.");
    expect(row.title).toBe("Hello class. Today you will finish the 5.3 notes. My completed notes are below. Homework:…");
    expect(row.materials).toEqual([{ title: "Jan 12, 2027 at 2:05 PM.jpg", kind: "Image", url: "https://drive.google.com/file/d/NOTES1/view" }]);
    expect(isHomework(row)).toBe(false);
  });

  it("a photo Classroom shows no type for keeps its file name, and the words above it stay in the post", () => {
    const bare = { ...post, links: [{ label: "Attachment: Jan 12, 2027 at 2:05 PM.jpg", url: "https://drive.google.com/file/d/NOTES2/view?usp=drive_web&authuser=2" }], text: ["Our finished notes from class today.", "Jan 12, 2027 at 2:05 PM.jpg"] };
    const row = classworkFromScrape(bare, "https://classroom.google.com/u/2/w/COURSE1/t/all", DAY)!;
    expect(row.materials).toEqual([{ title: "Jan 12, 2027 at 2:05 PM.jpg", kind: "Image", url: "https://drive.google.com/file/d/NOTES2/view" }]);
    expect(row.description).toBe("Our finished notes from class today.");
  });

  it("come in through a snapshot, reach the class notes, and never count as homework", async () => {
    const said = item({ id: "700000000901", kind: "announcement", topic: null, title: "Quiz on Friday covers 5.1 to 5.3", description: "Quiz on Friday covers 5.1 to 5.3. Bring a calculator.", status: null, url: null });
    await applySnapshot(snap([worksheet, said]), { day: DAY });
    expect(rows().find((r) => r.kind === "announcement")).toMatchObject({ topic: "Announcements", category: "lesson" }); // a quiz mentioned in a post is not itself a quiz
    expect(homework().map((a) => a.title)).toEqual(["Lesson 5.3 worksheet"]);
    expect(fake.rows<ImportRow>("imports")[0].raw_text).toContain("[Announcement from the teacher]");
    expect(fake.rows<ImportRow>("imports")[0].raw_text).toContain("Bring a calculator");
  });

  it("an announcement alone does not switch a new class on", async () => {
    await applySnapshot(Snapshot.parse({ collector: "browser", taken_at: `${DAY}T15:00:00Z`, courses: [{ id: "700000000200", name: "Chess Club", complete: true, items: [item({ id: "700000000902", kind: "announcement", topic: null, title: "Meeting moved to Thursday", status: null })] }] }), { day: DAY });
    expect(fake.rows<ClassRow>("classes")[0]).toMatchObject({ name: "Chess Club", active: false });
    expect(fake.rows("imports")).toHaveLength(0);
  });
});

describe("other sources defer to the Classroom record", () => {
  it("knows which Classroom items are on record, by the number in their link", async () => {
    await applySnapshot(snap([worksheet]), { day: DAY });
    const cls = fake.rows<ClassRow>("classes")[0];
    const onRecord = await itemsOnRecord(cls.id);
    expect(onRecord.has(linkedItem(worksheet.url)!)).toBe(true);
    expect(onRecord.has("700000000999")).toBe(false);
  });

  it("a different collector's wording of the same homework is not logged as a change", async () => {
    await applySnapshot(snap([worksheet]), { day: DAY });
    const before = fake.rows("homework_changes").length;
    const reworded = { ...worksheet, description: `${worksheet.description} (worded another way)` };
    await applySnapshot(Snapshot.parse({ ...snap([reworded], { collector: "browser" }), taken_at: `${DAY}T18:00:00Z` }), { day: DAY });
    expect(homework()[0].description).toContain("worded another way");
    expect(fake.rows("homework_changes")).toHaveLength(before);
  });
});

describe("grades from the Your work page", () => {
  it("puts each grade on its item and notices work the Classwork page did not show", () => {
    const course = {
      id: "COURSE1",
      name: "Art",
      items: [{ id: "1", pos: 0, title: "Poster", head: ["Assignment", "Poster", "No due date"], status: ["Graded"] }],
      work: [{ id: "1", earned: 9, possible: 10, notes: [] }, { id: "2", title: "Exit slip", earned: null, possible: null, notes: ["Missing"] }],
    };
    const { items, unlisted } = withWork(course);
    expect(classworkFromScrape(items[0], null, DAY)).toMatchObject({ classroom_status: "Graded", grade: "9/10", points: "10" });
    expect(unlisted.map((w) => w.id)).toEqual(["2"]);
  });
});

describe("the homework list follows classwork", () => {
  it("adds dated work once and leaves undated notes out", async () => {
    await applySnapshot(snap([worksheet, notes]), { day: DAY });
    const cls = fake.rows<ClassRow>("classes")[0];
    expect(await syncHomework(cls.id, DAY)).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    expect(homework()).toHaveLength(1);
  });

  it("hears that undated missing work was handed in", async () => {
    const lab = item({ id: "700000000004", title: "Lab write-up", status: "Missing" });
    await applySnapshot(snap([lab]), { day: DAY });
    expect(homework().map((a) => a.status)).toEqual(["missing"]);
    // Handed in with no due date, the item is no longer homework by rule, but the row on the list still follows it.
    await applySnapshot(snap([{ ...lab, status: "Turned in" }]), { day: DAY });
    expect(homework().map((a) => [a.status, a.classroom_status])).toEqual([["submitted", "Turned in"]]);
    expect(homeworkState(homework()[0], DAY)).toBe("done");
  });
});

describe("one rule for status: the gradebook first, then Classroom", () => {
  const taken_at = "2027-01-13T12:00:00Z";
  const entry = { course: "Algebra 1", title: "5.3 WS", due: "2027-01-15", taken_at };

  it("puts a status changed by hand back at the next reading, even when Classroom has not changed", async () => {
    const done = { ...worksheet, status: "Turned in" };
    await applySnapshot(snap([done]), { day: DAY });
    homework()[0].status = "missing";
    await applySnapshot(snap([done]), { day: DAY });
    expect(homework()[0]).toMatchObject({ status: "submitted", classroom_status: "Turned in" });
  });

  it("lets a gradebook mark close work Classroom still calls missing", async () => {
    const late = { ...worksheet, due_date: "2027-01-08", status: "Missing" };
    await applySnapshot(snap([late]), { day: DAY });
    expect(homeworkState(homework()[0], DAY)).toBe("missing");
    homework()[0].gradebook = { ...entry, due: "2027-01-08", score: "14/14 · 100%" };
    await applySnapshot(snap([late]), { day: DAY });
    expect(homework()[0]).toMatchObject({ status: "graded", classroom_status: "Missing" });
    expect(homeworkState(homework()[0], DAY)).toBe("done");
  });

  it("keeps work Classroom shows handed in done while the gradebook counts it as missing", async () => {
    const done = { ...worksheet, due_date: "2027-01-08", status: "Turned in" };
    await applySnapshot(snap([done]), { day: DAY });
    homework()[0].gradebook = { ...entry, due: "2027-01-08", score: "M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)" };
    homework()[0].status = "missing"; // as it was once set by hand from the gradebook
    await applySnapshot(snap([done]), { day: DAY });
    expect(homework()[0].status).toBe("submitted");
    expect(homeworkState(homework()[0], DAY)).toBe("done");
  });
});

describe("the hand-in itself", () => {
  const asked = item({ id: "700000000005", title: "Exit question", kind: "question", due_date: "2027-01-12", status: "Turned in", turned_in_at: "2027-01-12T20:15:00Z", answer: "  Seven  " });

  it("records when work was handed in and what was answered", async () => {
    await applySnapshot(snap([asked]), { day: DAY });
    expect(rows()[0]).toMatchObject({ turned_in_at: "2027-01-12T20:15:00.000Z", answer: "Seven" });
  });

  it("does not take the same moment, written the database's way, for a change", async () => {
    await applySnapshot(snap([asked]), { day: DAY });
    rows()[0].turned_in_at = "2027-01-12T20:15:00+00:00";
    const stamp = rows()[0].updated_at;
    await applySnapshot(snap([asked]), { day: DAY });
    expect(rows()[0].turned_in_at).toBe("2027-01-12T20:15:00+00:00"); // left as it was: nothing was written
    expect(rows()[0].updated_at).toBe(stamp);
  });

  it("keeps them when a collector that cannot see them reads the item", async () => {
    await applySnapshot(snap([asked]), { day: DAY });
    const old = { ...asked };
    delete old.turned_in_at;
    delete old.answer;
    await applySnapshot(snap([old]), { day: DAY });
    expect(rows()[0]).toMatchObject({ turned_in_at: "2027-01-12T20:15:00.000Z", answer: "Seven" });
  });
});

describe("a missed reading", () => {
  const now = new Date("2027-01-13T19:30:00Z");
  beforeEach(() => {
    vi.stubEnv("ALLOWED_EMAILS", "parent@example.com:parent,kid@example.com:student");
  });

  it("is not missed before any collector has reported", async () => {
    expect(await classroomFreshness(now)).toMatchObject({ configured: false, stale: false });
    expect((await alertIfStale(now)).results).toEqual([]);
  });

  it("says nothing while readings are coming in", async () => {
    await fake.from("classroom_runs").insert({ collector: "browser", ok: true, received_at: "2027-01-13T13:05:00Z" });
    expect(await classroomFreshness(now)).toMatchObject({ configured: true, stale: false });
  });

  it("tells each parent once a day when the last good reading is old or the last try failed", async () => {
    await fake.from("classroom_runs").insert({ collector: "browser", ok: true, received_at: "2027-01-12T13:05:00Z" });
    await recordFailedRun({ collector: "browser", taken_at: "2027-01-13T19:05:00Z", ok: false, error: "The student is signed out of Google." });
    fake.rows<{ received_at: string }>("classroom_runs")[1].received_at = "2027-01-13T19:05:00Z";
    const f = await classroomFreshness(now);
    expect(f.stale).toBe(true);
    expect(f.what).toContain("signed out");
    const first = await alertIfStale(now);
    expect(first.results).toHaveLength(1); // the parent, not the student
    const second = await alertIfStale(now);
    expect(second.results).toEqual(["already_sent"]);
    expect(fake.rows("reminders_log")).toHaveLength(1);
  });
});

describe("the daily email", () => {
  it("lists what is new in Classroom that is not homework, and when Classroom was last read", async () => {
    await applySnapshot(snap([worksheet, notes]), { day: DAY });
    fake.rows<{ received_at: string }>("classroom_runs")[0].received_at = "2027-01-14T18:00:00Z";
    const guide = item({ id: "700000000006", title: "Unit 5 study guide", kind: "material", position: 5, status: null });
    const quiz = item({ id: "700000000007", title: "Unit 5 quiz", position: 6, due_date: "2027-01-19" });
    await applySnapshot(snap([{ ...worksheet, status: "Graded", grade: "18/20" }, notes, guide, quiz]), { day: "2027-01-14" });
    for (const c of fake.rows<{ created_at: string }>("classwork_changes")) c.created_at = "2027-01-14T18:00:00Z";
    for (const c of fake.rows<{ created_at: string }>("homework_changes")) c.created_at = "2027-01-14T18:00:00Z";
    fake.rows<{ received_at: string }>("classroom_runs")[1].received_at = "2027-01-14T18:00:00Z";
    const d = await buildDailyUpdate({ now: new Date("2027-01-14T20:00:00Z") });
    // the quiz is homework, so it is in the homework lines; its classwork line is not repeated
    expect(d.classroom.items.map((i) => [i.title, i.what])).toEqual(expect.arrayContaining([["Unit 5 study guide", "new"], ["Lesson 5.3 worksheet", "graded: 18/20"]]));
    expect(d.classroom.items.map((i) => i.title)).not.toContain("Unit 5 quiz");
    expect(d.changes.map((c) => c.title)).toContain("Unit 5 quiz");
    expect(d.classroom.lastRead).toBeTruthy();
    expect(d.classroom.stale).toBeNull();
  });
});

describe("which attachments the class-notes review is shown", () => {
  const row = (over: Partial<ClassworkRow>): ClassworkRow =>
    ({ id: "w1", class_id: "c1", external_id: "1", kind: "assignment", topic: "Unit 5", position: 0, title: "5.3 notes", description: "", posted_date: "2027-01-11", edited_date: null, due_date: null, classroom_status: null, grade: null, points: null, materials: [{ title: "board.jpg", kind: "Image", url: "https://drive.google.com/file/d/FILE1/view" }], submitted: [{ title: "mine.jpg", kind: "Image", url: "https://drive.google.com/file/d/MINE/view" }], source_url: null, source_updated_at: null, category: "lesson", category_locked: false, optional: false, removed_at: null, first_seen: "2027-01-11", last_seen: DAY, created_at: "", updated_at: "", ...over }) as ClassworkRow;
  const copy = (over: Partial<ClassworkFileRow>): ClassworkFileRow => ({ id: "f1", classwork_id: "w1", url: "https://drive.google.com/file/d/FILE1/view", title: "board.jpg", storage_path: "classwork/c1/w1/a", content_type: "image/jpeg", bytes: 400_000, fetched_at: "", reviewed_at: null, ...over });

  it("takes the teacher's photos and PDFs once, oldest first, and leaves the rest", () => {
    const old = row({ id: "w0", title: "September notes", posted_date: "2026-09-10", materials: [{ title: "old.jpg", kind: "Image", url: "https://drive.google.com/file/d/OLD/view" }] });
    const later = row({ id: "w2", title: "5.4 notes", posted_date: "2027-01-12", materials: [{ title: "guide.pdf", kind: "PDF", url: "https://drive.google.com/file/d/GUIDE/view" }, { title: "sheet.docx", kind: "Microsoft Word", url: "https://drive.google.com/file/d/DOCX/view" }] });
    const gone = row({ id: "w3", removed_at: "2027-01-12T00:00:00Z" });
    const files = [
      copy({ id: "guide", classwork_id: "w2", url: "https://drive.google.com/file/d/GUIDE/view?usp=drive_web", title: "guide.pdf", content_type: "application/pdf" }),
      copy({ id: "board" }),
      copy({ id: "mine", url: "https://drive.google.com/file/d/MINE/view", title: "mine.jpg" }), // handed in by the student
      copy({ id: "seen", reviewed_at: "2027-01-12T00:00:00Z" }),
      copy({ id: "old", classwork_id: "w0", url: "https://drive.google.com/file/d/OLD/view" }), // history
      copy({ id: "word", classwork_id: "w2", url: "https://drive.google.com/file/d/DOCX/view", content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
      copy({ id: "huge", classwork_id: "w2", url: "https://drive.google.com/file/d/GUIDE/view", content_type: "application/pdf", bytes: 40_000_000 }),
      copy({ id: "removed", classwork_id: "w3" }),
    ];
    const picked = pickForReview([row({}), old, later, gone], files, DAY);
    expect(picked.send.map((f) => f.file.id)).toEqual(["board", "guide"]);
    expect(picked.waiting).toBe(0);
  });

  it("takes a few at a time and says how many are waiting", () => {
    const many = Array.from({ length: FILES_PER_REVIEW + 5 }, (_, i) => ({ title: `p${i}.jpg`, kind: "Image", url: `https://drive.google.com/file/d/F${i}/view` }));
    const files = many.map((m, i) => copy({ id: `f${i}`, url: m.url, title: m.title }));
    const picked = pickForReview([row({ materials: many })], files, DAY);
    expect(picked.send).toHaveLength(FILES_PER_REVIEW);
    expect(picked.waiting).toBe(5);
  });

  it("tells the review what the teacher wrote beside a file", () => {
    const said = row({ id: "w5", kind: "announcement", topic: "Announcements", title: "I am out today. My finished 5.3 notes are below.…", description: "I am out today. My finished 5.3 notes are below.\nHomework: page 212, 2-20 even.", materials: [{ title: "notes.jpg", kind: "Image", url: "https://drive.google.com/file/d/N1/view" }] });
    const picked = pickForReview([row({}), said], [copy({ id: "board" }), copy({ id: "notes", classwork_id: "w5", url: "https://drive.google.com/file/d/N1/view", title: "notes.jpg" })], DAY);
    expect(describeFiles(picked.send)).toEqual([
      'Attachment 1: "board.jpg" from [Lesson] 5.3 notes, unit: Unit 5, posted 2027-01-11',
      'Attachment 2: "notes.jpg" from an announcement from the teacher, posted 2027-01-11. The teacher wrote: "I am out today. My finished 5.3 notes are below. Homework: page 212, 2-20 even."',
    ]);
  });
});

describe("the one-time cleanup", () => {
  const TODAY = "2026-12-24";
  const hw = (over: Partial<AssignmentRow> & { id: string; title: string }): AssignmentRow =>
    ({ class_id: "c1", description: "", due_date: null, type: "homework", status: "assigned", materials: [], source_url: null, source_import_ids: [], student_done_at: null, parent_mark: null, parent_mark_at: null, posted_date: null, classwork_id: null, created_at: "", updated_at: "", ...over }) as AssignmentRow;
  const work = (over: Partial<ClassworkRow> & { id: string; external_id: string; title: string }): ClassworkRow =>
    ({ class_id: "c1", kind: "assignment", topic: null, position: 0, description: "", posted_date: "2026-12-01", edited_date: null, due_date: null, classroom_status: "Assigned", grade: null, points: null, materials: [], submitted: [], source_url: null, source_updated_at: null, category: "assignment", category_locked: false, optional: false, removed_at: null, first_seen: TODAY, last_seen: TODAY, created_at: "", updated_at: "", ...over }) as ClassworkRow;
  const link = (n: string) => `https://classroom.google.com/u/2/c/Q09VUlNF/a/${Buffer.from(n).toString("base64").replace(/=+$/, "")}/details`;

  it("reads the classwork item out of a homework link", () => {
    expect(linkedItem(link("700000000001"))).toBe("700000000001");
    expect(linkedItem("https://example.com/x")).toBeNull();
    expect(linkedItem(null)).toBeNull();
  });

  it("decides what goes, what closes and what joins up", () => {
    const plan = planCleanup({
      today: TODAY,
      cutoff: "2026-11-01",
      imports: [{ id: "seed1", source: "seed", content_hash: "x" }, { id: "seed2", source: "json", content_hash: sha256("seed:item:0:v1") }, { id: "real", source: "gdoc", content_hash: "y" }],
      assignments: [
        hw({ id: "fake", title: "Sample packet", due_date: "2026-12-25", source_import_ids: ["seed2"] }),
        hw({ id: "notes", title: "12/9 notes", source_url: link("700000000001"), source_import_ids: ["real"] }),
        hw({ id: "notes-set", title: "12/10 notes", source_url: link("700000000002"), source_import_ids: ["real"] }),
        hw({ id: "sept", title: "September essay", due_date: "2026-09-04", status: "missing", source_url: link("700000000003"), source_import_ids: ["real"] }),
        hw({ id: "dec", title: "December essay", due_date: "2026-12-05", status: "missing", source_url: link("700000000004"), source_import_ids: ["real"] }),
        hw({ id: "handed", title: "October lab", due_date: "2026-10-10", status: "submitted", source_url: link("700000000005"), source_import_ids: ["real"] }),
        hw({ id: "loose", title: "Bring a calculator", source_import_ids: ["real"] }),
      ],
      classwork: [
        work({ id: "w1", external_id: "700000000001", title: "12/9 notes" }),
        work({ id: "w2", external_id: "700000000002", title: "12/10 notes" }),
        work({ id: "w3", external_id: "700000000003", title: "September essay", due_date: "2026-09-04", classroom_status: "Missing", posted_date: "2026-09-01" }),
        work({ id: "w4", external_id: "700000000004", title: "December essay", due_date: "2026-12-05", classroom_status: "Missing" }),
        work({ id: "w5", external_id: "700000000005", title: "October lab", due_date: "2026-10-10", classroom_status: "Turned in", posted_date: "2026-10-01" }),
        work({ id: "w6", external_id: "700000000006", title: "October quiz", due_date: "2026-10-20", classroom_status: "Missing", posted_date: "2026-10-15" }),
        work({ id: "w7", external_id: "700000000007", title: "Winter project", due_date: "2027-01-08" }),
      ],
      sets: [
        { id: "s-seed", title: "Warm-up", assignment_id: null, plan_key: SEED_PLAN_KEY, status: "ready" },
        { id: "s-fake", title: "Practice: Sample packet", assignment_id: "fake", plan_key: "asg:fake", status: "ready" },
        { id: "s-notes", title: "Practice: 12/10 notes", assignment_id: "notes-set", plan_key: "asg:notes-set", status: "ready" },
      ],
      practised: new Set(["s-seed"]),
    });
    expect(plan.sample.imports).toEqual(["seed1", "seed2"]);
    expect(plan.sample.assignments.map((a) => a.id)).toEqual(["fake"]);
    expect(plan.sample.retireSets).toEqual(["s-seed"]); // practised: the history stays
    expect(plan.sample.deleteSets).toEqual(["s-fake"]);
    expect(plan.links).toHaveLength(5);
    expect(plan.undated.remove.map((a) => a.id)).toEqual(["notes"]);
    expect(plan.undated.dismiss.map((a) => a.id)).toEqual(["notes-set"]); // it has a practice set
    expect(plan.undated.unmatched.map((a) => a.id)).toEqual(["loose"]);
    expect(plan.adopt.map((w) => w.id)).toEqual(["w6", "w7"]);
    expect(plan.old.assignments.map((a) => a.id)).toEqual(["sept"]);
    expect(plan.old.adopted.map((w) => w.id)).toEqual(["w6"]);
    expect(plan.before).toMatchObject({ missing: 2 });
    expect(plan.after).toMatchObject({ missing: 1, todo: 2 }); // December essay; the loose reminder and the winter project
  });

  it("takes only the sample's lines out of the class notes", () => {
    const doc = { current_unit: "Unit 5: Sample", topics_covered: ["Real topic"], skills: [], textbook: null, teacher_question_styles: ["Packet problems: solve and graph", "Word problems"], upcoming_assessments: [{ title: "Unit 5 Test: Sample", date: "2026-12-29" }, { title: "Chapter 7 quiz", date: "2027-01-08" }], student_strengths: [], recurring_mistakes: [], notes: ["Homework came from the Unit 5 packet", "Real note"] } as ContextDoc;
    const out = withoutSample({ doc, unsure: ["The Unit 5 Test may be wrong", "Something else"] }, ["Sample packet"])!;
    expect(out.doc.notes).toEqual(["Real note"]);
    expect(out.doc.teacher_question_styles).toEqual(["Word problems"]);
    expect(out.doc.upcoming_assessments.map((a) => a.title)).toEqual(["Chapter 7 quiz"]);
    expect(out.doc.current_unit).toBeNull();
    expect(out.unsure).toEqual(["Something else"]);
    expect(withoutSample({ doc: { ...doc, current_unit: null, notes: [], teacher_question_styles: [], upcoming_assessments: [] }, unsure: [] }, [])).toBeNull();
  });
});

describe("normalized homework sync", () => {
  it("retains an announcement extension while updating submission status", async () => {
    await applySnapshot(snap([worksheet]), { day: DAY });
    const a=homework()[0];
    a.due_date="2027-01-21";
    a.schoolwork={id:"packet",state:"active",kind:"assignment",mode:"online",override:true,requirements:[],topics:[],time:null};
    await applySnapshot(snap([{...worksheet,status:"Turned in"}]), {day:DAY});
    expect(homework()).toHaveLength(1);
    expect(homework()[0]).toMatchObject({due_date:"2027-01-21",status:"submitted",id:a.id});
  });
  it("does not post the Stream item in email a second time",async()=>{
    await applySnapshot(snap([worksheet]),{day:DAY});
    const post=item({id:"post",kind:"announcement",title:"Don't forget",description:"Remember the worksheet."});
    await applySnapshot(snap([worksheet,post]),{day:DAY});
    const w=rows().find(r=>r.kind==="announcement")!;
    fake.seed("schoolwork_items",[{id:"i",assignment_id:homework()[0].id,state:"active",doc:{kind:"assignment"}}]);
    fake.seed("schoolwork_sources",[{item_id:"i",extraction_id:"e",position:0}]);
    fake.seed("schoolwork_extractions",[{id:"e",classwork_id:w.id}]);
    const data=await buildDailyUpdate();
    expect(data.classroom.items.some(i=>i.title===post.title)).toBe(false);
  });
});

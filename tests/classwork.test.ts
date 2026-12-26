import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));

import { classForCourse, classroomDate, classroomTime, classworkFromScrape, cleanUrl, loadClasswork, upsertClasswork, type ScrapedItem } from "@/lib/ingest/classwork";
import { downloadUrl, fileKey, matchFiles, missingFiles, wantedFrom } from "@/lib/ingest/classwork-files";
import { mergeClasses } from "@/lib/ingest/merge";
import type { ClassRow, ClassworkRow } from "@/lib/types";

const TODAY = "2027-01-13"; // a Wednesday

/** Made-up items in the shape the browser snippet produces. No real names or coursework. */
const worksheet: ScrapedItem = {
  id: "700000000001",
  pos: 0,
  topic: "Unit 5",
  title: "Lesson 5.3 Practice",
  head: ["Assignment", "Lesson 5.3 Practice", "Due Jan 15, 11:59 PM", "Due Jan 15, 11:59 PM"],
  posted: "Posted Jan 11 (Edited Jan 12)",
  status: ["Assigned"],
  description: "Problems 1-20.\nShow your work.",
  links: [
    { label: "Attachment: PDF: Lesson 5.3.pdf", url: "https://drive.google.com/file/d/FILE1/view?usp=drive_web&authuser=2" },
    { label: "Attachment: PDF: Lesson 5.3.pdf", url: "https://drive.google.com/file/d/FILE1/view?usp=drive_web&authuser=2" },
    { label: "Attachment: Link to https://example.com/practice?set=5", url: "https://example.com/practice?set=5" },
    { label: "Attachment: Google Docs: My answers", url: "https://docs.google.com/document/d/DOC1/edit?authuser=2", mine: true },
    { label: "View instructions", url: "https://classroom.google.com/u/2/c/COURSE1/a/ITEM1/details" },
  ],
  text: ["Posted Jan 11 (Edited Jan 12)", "Assigned", "Problems 1-20.", "Lesson 5.3.pdf", "PDF", "Practice set 5", "https://example.com/practice?set=5", "View instructions"],
};
const slides: ScrapedItem = { id: "700000000002", pos: 1, topic: "Unit 5", title: "Lesson 5.3 Slides", head: ["Material", "Lesson 5.3 Slides", "Posted Jan 11", "Posted Jan 11"], posted: null, status: [], description: "", links: [], text: [] };

describe("classroomDate", () => {
  it("preserves local classroom deadlines without inventing a time", () => {
    expect(classroomTime("Due tomorrow, 12:00 AM")).toBe("00:00");
    expect(classroomTime("Due Friday, 12:05 PM")).toBe("12:05");
    expect(classroomTime("Due Jan 15, 16:15")).toBe("16:15");
    expect(classroomTime("Due today")).toBeNull();
    expect(classroomTime("Due tomorrow, 24:00")).toBeNull();
    expect(classworkFromScrape(worksheet, null, TODAY)?.due_time).toBe("23:59");
  });

  it("reads the forms Classroom uses", () => {
    expect(classroomDate("Due Dec 9, 8:51 PM", TODAY)).toBe("2027-12-09");
    expect(classroomDate("Posted Sep 3, 2026", TODAY)).toBe("2026-09-03");
    expect(classroomDate("Posted Jan 4", TODAY)).toBe("2027-01-04");
    expect(classroomDate("Due Tomorrow, 11:59 PM", TODAY, "ahead")).toBe("2027-01-14");
    expect(classroomDate("Posted Yesterday", TODAY)).toBe("2027-01-12");
    expect(classroomDate("Posted 10:42 AM", TODAY)).toBe(TODAY);
    expect(classroomDate("No due date", TODAY)).toBeNull();
    expect(classroomDate(null, TODAY)).toBeNull();
  });

  it("takes a bare weekday as the coming one when due and the last one when posted", () => {
    expect(classroomDate("Due Friday, 11:59 PM", TODAY, "ahead")).toBe("2027-01-15");
    expect(classroomDate("Posted Monday", TODAY)).toBe("2027-01-11");
  });
});

describe("classworkFromScrape", () => {
  it("turns an opened assignment into a row", () => {
    const row = classworkFromScrape(worksheet, null, TODAY)!;
    expect(row).toMatchObject({
      external_id: "700000000001",
      kind: "assignment",
      topic: "Unit 5",
      position: 0,
      title: "Lesson 5.3 Practice",
      description: "Problems 1-20.\nShow your work.",
      posted_date: "2027-01-11",
      edited_date: "2027-01-12",
      due_date: "2027-01-15",
      classroom_status: "Assigned",
      grade: null,
      source_url: "https://classroom.google.com/u/2/c/COURSE1/a/ITEM1/details",
      partial: false,
    });
    // each card links twice; account markers are dropped; a web link takes the title shown above its address
    expect(row.materials).toEqual([
      { title: "Lesson 5.3.pdf", kind: "PDF", url: "https://drive.google.com/file/d/FILE1/view" },
      { title: "Practice set 5", kind: "Link", url: "https://example.com/practice?set=5" },
    ]);
    expect(row.submitted).toEqual([{ title: "My answers", kind: "Google Docs", url: "https://docs.google.com/document/d/DOC1/edit" }]);
  });

  it("reads a material's posted date from its row and tells a grade from a status", () => {
    expect(classworkFromScrape(slides, "https://classroom.google.com/w/COURSE1/t/all", TODAY)).toMatchObject({ kind: "material", posted_date: "2027-01-11", due_date: null, source_url: "https://classroom.google.com/w/COURSE1/t/all" });
    expect(classworkFromScrape({ ...worksheet, status: ["Graded", "18/20"] }, null, TODAY)).toMatchObject({ classroom_status: "Graded", grade: "18/20" });
    expect(classworkFromScrape({ id: "", pos: 0 }, null, TODAY)).toBeNull();
  });

  it("keeps the parts of a link that matter", () => {
    expect(cleanUrl("https://example.com/join?c=abc&authuser=2")).toBe("https://example.com/join?c=abc");
  });
});

describe("storing classwork", () => {
  let cls: ClassRow;
  beforeEach(() => {
    fake = new FakeDb();
    fake.seed("classes", [{ name: "Algebra 1", external_id: "COURSE1", aliases: [] }, { name: "Art", aliases: ["Studio Art"] }]);
    cls = fake.rows<ClassRow>("classes")[0];
  });
  const rows = (...items: ScrapedItem[]) => items.map((i) => classworkFromScrape(i, null, TODAY)!);

  it("adds each item once and only moves 'last seen' when nothing changed", async () => {
    expect(await upsertClasswork(cls.id, rows(worksheet, slides), TODAY)).toMatchObject({ created: 2, updated: 0, unchanged: 0 });
    expect(await upsertClasswork(cls.id, rows(worksheet, slides), "2027-01-14")).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    const stored = fake.rows<ClassworkRow>("classwork");
    expect(stored).toHaveLength(2);
    expect(stored.map((r) => [r.first_seen, r.last_seen])).toEqual([[TODAY, "2027-01-14"], [TODAY, "2027-01-14"]]);
  });

  it("sees no change when the database returns an attachment's fields in another order", async () => {
    await upsertClasswork(cls.id, rows(worksheet), TODAY);
    const stored = fake.rows<ClassworkRow>("classwork")[0];
    stored.materials = stored.materials.map((m) => ({ url: m.url, kind: m.kind, title: m.title }));
    expect(await upsertClasswork(cls.id, rows(worksheet), "2027-01-14")).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
  });

  it("updates the same row when Classroom's status changes", async () => {
    await upsertClasswork(cls.id, rows(worksheet), TODAY);
    expect(await upsertClasswork(cls.id, rows({ ...worksheet, status: ["Turned in"] }), "2027-01-14")).toMatchObject({ created: 0, updated: 1, unchanged: 0 });
    expect(fake.rows<ClassworkRow>("classwork")).toMatchObject([{ classroom_status: "Turned in", first_seen: TODAY, last_seen: "2027-01-14" }]);
  });

  it("does not wipe known details when an item could not be opened", async () => {
    await upsertClasswork(cls.id, rows(worksheet), TODAY);
    const unread: ScrapedItem = { id: worksheet.id, pos: 3, topic: "Unit 5", title: worksheet.title, head: worksheet.head, error: "details did not open" };
    // a new place in the list is bookkeeping, not an update anyone would notice
    expect(await upsertClasswork(cls.id, rows(unread), "2027-01-14")).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    expect(fake.rows<ClassworkRow>("classwork")[0]).toMatchObject({ position: 3, description: "Problems 1-20.\nShow your work.", classroom_status: "Assigned" });
    expect(fake.rows<ClassworkRow>("classwork")[0].materials).toHaveLength(2);
  });

  it("matches a course by its Classroom id, then by a name the class has gone by, and never creates a class", async () => {
    const classes = fake.rows<ClassRow>("classes");
    expect(classForCourse(classes, { id: "COURSE1", name: "8B Algebra" })?.name).toBe("Algebra 1");
    expect(classForCourse(classes, { id: "COURSE2", name: "studio art" })?.name).toBe("Art");
    expect(classForCourse(classes, { id: "COURSE3", name: "Algebra 1" })).toBeNull(); // that name belongs to another course
    const loads = await loadClasswork({ scraped_at: "2027-01-13T15:00:00Z", courses: [{ id: "COURSE1", name: "8B Algebra", items: [worksheet, slides] }, { id: "COURSE9", name: "Chess Club", items: [slides] }] }, { today: TODAY });
    expect(loads.map((l) => [l.className, l.result?.created ?? null])).toEqual([["Algebra 1", 2], [null, null]]);
    expect(fake.rows("classes")).toHaveLength(2);
    expect(fake.rows("classwork")).toHaveLength(2);
  });
});

describe("classwork files", () => {
  const item = (id: string, materials: { title: string; kind: string; url: string }[], submitted: { title: string; kind: string; url: string }[] = []) => ({ id, class_id: "c1", materials, submitted });
  const pdf = { title: "Lesson 5.3.pdf", kind: "PDF", url: "https://drive.google.com/file/d/FILE1/view" };
  const photo = { title: "Jan 11, 2027 at 8:42 AM(1).jpg", kind: "Image", url: "https://drive.google.com/file/d/FILE2/view" };
  const doc = { title: "My answers: Unit 5", kind: "Google Docs", url: "https://docs.google.com/document/d/DOC1/edit" };

  it("knows what can be downloaded", () => {
    expect(downloadUrl(pdf.url)).toBe("https://drive.google.com/uc?export=download&id=FILE1");
    expect(downloadUrl(doc.url)).toBe("https://docs.google.com/document/d/DOC1/export?format=pdf");
    expect(downloadUrl("https://docs.google.com/presentation/d/DECK1/edit")).toBe("https://docs.google.com/presentation/d/DECK1/export/pdf");
    expect(downloadUrl("https://docs.google.com/forms/d/e/FORM1/viewform")).toBeNull();
    expect(downloadUrl("https://drive.google.com/drive/folders/FOLDER1")).toBeNull();
    expect(downloadUrl("https://example.com/page")).toBeNull();
  });

  it("wants files and documents, not videos or web links", () => {
    const wanted = wantedFrom([item("w1", [pdf, { title: "Lecture.mp4", kind: "Video", url: "https://drive.google.com/file/d/VID1/view" }, { title: "Practice", kind: "Link", url: "https://example.com/p" }], [doc])]);
    expect(wanted.map((w) => w.title)).toEqual(["Lesson 5.3.pdf", "My answers: Unit 5"]);
  });

  it("pairs downloads with attachments by name, as the browser saves them", () => {
    const wanted = wantedFrom([item("w1", [pdf, photo], [doc]), item("w2", [{ ...photo, title: "Jan 11, 2027 at 8:42 AM.jpg", url: "https://drive.google.com/file/d/FILE3/view" }])]);
    // ":" becomes "_", a Google Doc is exported as "<title>.pdf", and a repeated name gets " (1)"
    const { matches, unmatched, unclear } = matchFiles(wanted, ["Lesson 5.3 (1).pdf", "Jan 11, 2027 at 8_42 AM(1).jpg", "Jan 11, 2027 at 8_42 AM.jpg", "My answers_ Unit 5.pdf", "holiday.jpg"]);
    expect(matches.map((m) => [m.name, m.wanted.url.match(/\/d\/(\w+)/)![1]])).toEqual([["Lesson 5.3 (1).pdf", "FILE1"], ["Jan 11, 2027 at 8_42 AM(1).jpg", "FILE2"], ["Jan 11, 2027 at 8_42 AM.jpg", "FILE3"], ["My answers_ Unit 5.pdf", "DOC1"]]);
    expect(unmatched).toEqual(["holiday.jpg"]);
    expect(unclear).toEqual([]);
    expect(fileKey("Lesson 5.3 (1).pdf")).toBe(fileKey("lesson 5.3.pdf"));
  });

  it("leaves a file alone when two different attachments share its name", () => {
    const wanted = wantedFrom([item("w1", [pdf]), item("w2", [{ ...pdf, url: "https://drive.google.com/file/d/OTHER/view" }])]);
    expect(matchFiles(wanted, ["Lesson 5.3.pdf"])).toMatchObject({ matches: [], unclear: ["Lesson 5.3.pdf"] });
  });

  it("lists only attachments without a stored copy, and classwork follows a merged class", async () => {
    fake = new FakeDb();
    fake.seed("classes", [{ name: "Algebra 1", external_id: "COURSE1", aliases: [] }, { name: "8B Algebra", aliases: [] }]);
    const [keep, gone] = fake.rows<ClassRow>("classes");
    await upsertClasswork(gone.id, [classworkFromScrape(worksheet, null, TODAY)!], TODAY);
    const row = fake.rows<ClassworkRow>("classwork")[0];
    // the student's own file first: feedback on it is waiting
    expect((await missingFiles()).map((w) => w.title)).toEqual(["My answers", "Lesson 5.3.pdf"]);
    fake.seed("classwork_files", [{ classwork_id: row.id, url: row.materials[0].url, title: "Lesson 5.3.pdf", storage_path: "classwork/x/y/z.pdf" }]);
    expect((await missingFiles()).map((w) => w.title)).toEqual(["My answers"]);
    await mergeClasses(gone.id, keep.id);
    expect(fake.rows<ClassworkRow>("classwork").map((r) => r.class_id)).toEqual([keep.id]);
  });
});

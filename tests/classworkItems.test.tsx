import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClassworkItem, TopicList } from "@/components/classwork/Items";
import { lessonsTab } from "@/lib/classroom/view";
import type { ClassworkFileRow, ClassworkRow } from "@/lib/types";

/** Made-up rows. */
const row = (o: Partial<ClassworkRow> & { id: string; title: string }): ClassworkRow => ({
  class_id: "c1", external_id: o.id, kind: "assignment", topic: null, position: 0, description: "", posted_date: null, edited_date: null, due_date: null, classroom_status: null, grade: null,
  materials: [], submitted: [], source_url: null, category: "assignment", category_locked: false, optional: false, points: null, removed_at: null, source_updated_at: null,
  first_seen: "2027-01-13", last_seen: "2027-01-13", created_at: "", updated_at: "", ...o,
});
const PDF = "https://drive.google.com/file/d/FILE1/view";
const PHOTO = "https://drive.google.com/file/d/FILE2/view";
const files: ClassworkFileRow[] = [
  { id: "f1", classwork_id: "a", url: PDF, title: "Lesson 5.3.pdf", storage_path: "classwork/c1/a/x", content_type: "application/pdf", bytes: 10, fetched_at: "" },
  { id: "f2", classwork_id: "n", url: PHOTO, title: "Board 1.jpg", storage_path: "classwork/c1/n/y", content_type: "image/jpeg", bytes: 10, fetched_at: "" },
];

describe("classwork items", () => {
  it("links stored copies through the given file route and leaves other links alone", () => {
    const a = row({ id: "a", title: "Lesson 5.3 Practice", topic: "Unit 5", due_date: "2027-01-15", classroom_status: "Missing", grade: "8/10", source_url: "https://classroom.google.com/c/X/a/Y/details", materials: [{ title: "Lesson 5.3.pdf", kind: "PDF", url: PDF }, { title: "Practice set", kind: "Link", url: "https://example.com/p" }], submitted: [{ title: "My answers", kind: "Google Docs", url: "https://docs.google.com/document/d/MINE/edit" }] });
    const html = renderToStaticMarkup(<ul><ClassworkItem row={a} files={files} fileBase="/api/parent/classwork/file" /></ul>);
    expect(html).toContain('href="/api/parent/classwork/file/f1"');
    expect(html).toContain('href="https://example.com/p"');
    expect(html).toContain("Student file: ");
    expect(html).toContain("Missing");
    expect(html).toContain("8/10");
    expect(html).toContain("due Jan 15");
  });

  it("shows what is new, what the teacher took down, and a parent's control", () => {
    const gone = row({ id: "g", title: "Old worksheet", removed_at: "2027-01-12T10:00:00Z" });
    const html = renderToStaticMarkup(
      <ul>
        <ClassworkItem row={gone} files={[]} fileBase="/x" fresh={new Map([["g", ["removed"]]])} control={(r) => <span>control for {r.id}</span>} />
      </ul>,
    );
    expect(html).toContain("line-through");
    expect(html).toContain("removed in Classroom");
    expect(html).toContain("Removed</span>");
    expect(html).toContain("control for g");
  });

  it("for the student: photos as thumbnails, no status, grade or handed-in work", () => {
    const notes = row({ id: "n", title: "Day 3 notes", category: "lesson", topic: "Unit 5", posted_date: "2027-01-12", classroom_status: "Assigned", grade: "5/5", materials: [{ title: "Board 1.jpg", kind: "Image", url: PHOTO }], submitted: [{ title: "Mine", kind: "Image", url: "https://example.com/mine" }] });
    const html = renderToStaticMarkup(<TopicList groups={lessonsTab([notes])} openFirst files={files} fileBase="/api/student/classwork/file" plain thumbs />);
    expect(html).toContain('<img src="/api/student/classwork/file/f2"');
    expect(html).toContain("Unit 5");
    expect(html).toContain("<details open");
    expect(html).not.toContain("Assigned");
    expect(html).not.toContain("5/5");
    expect(html).not.toContain("Mine");
  });

  it("opens a unit that has something new in it and counts it", () => {
    const rows = [row({ id: "a", title: "Slides", topic: "Unit 1", posted_date: "2027-01-20", category: "lesson" }), row({ id: "b", title: "Review game", topic: "Unit 2", posted_date: "2027-01-10", category: "practice" })];
    const html = renderToStaticMarkup(<TopicList groups={lessonsTab(rows)} files={[]} fileBase="/x" fresh={new Map([["b", ["edited"]]])} />);
    expect(html.match(/<details open/g)?.length).toBe(1);
    expect(html).toContain("1 new");
    expect(html).toContain("Edited");
    expect(html).toContain("Practice");
  });
});

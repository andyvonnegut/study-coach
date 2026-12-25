import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClassworkTable } from "@/components/ClassworkTable";
import type { ClassworkFileRow, ClassworkRow } from "@/lib/types";

/** Made-up rows. */
const row = (o: Partial<ClassworkRow> & { id: string; title: string; position: number }): ClassworkRow => ({
  class_id: "c1", external_id: o.id, kind: "assignment", topic: null, description: "", posted_date: null, edited_date: null, due_date: null, classroom_status: null, grade: null,
  materials: [], submitted: [], source_url: null, first_seen: "2027-01-13", last_seen: "2027-01-13", created_at: "", updated_at: "", ...o,
});

describe("ClassworkTable", () => {
  it("lays items out under their topics in page order and links stored copies", () => {
    const rows = [
      row({ id: "b", title: "Lesson 5.3 Slides", position: 1, topic: "Unit 5", kind: "material", posted_date: "2027-01-11" }),
      row({ id: "a", title: "Lesson 5.3 Practice", position: 0, topic: "Unit 5", due_date: "2027-01-15", classroom_status: "Missing", source_url: "https://classroom.google.com/c/X/a/Y/details", materials: [{ title: "Lesson 5.3.pdf", kind: "PDF", url: "https://drive.google.com/file/d/FILE1/view" }, { title: "Practice set", kind: "Link", url: "https://example.com/p" }] }),
      row({ id: "c", title: "Syllabus", position: 2, topic: "Start here" }),
    ];
    const files: ClassworkFileRow[] = [{ id: "f1", classwork_id: "a", url: "https://drive.google.com/file/d/FILE1/view", title: "Lesson 5.3.pdf", storage_path: "classwork/c1/a/x.pdf", content_type: "application/pdf", bytes: 10, fetched_at: "" }];
    const html = renderToStaticMarkup(<ClassworkTable rows={rows} files={files} />);
    expect(html.indexOf("Unit 5")).toBeLessThan(html.indexOf("Start here"));
    expect(html.indexOf("Lesson 5.3 Practice")).toBeLessThan(html.indexOf("Lesson 5.3 Slides"));
    expect(html).toContain('href="/api/parent/classwork/file/f1"'); // the stored copy
    expect(html).toContain('href="https://example.com/p"'); // no copy: the original link
    expect(html).toContain("Missing");
    expect(html).toContain("Jan 15");
  });

  it("says so when there is nothing yet", () => {
    expect(renderToStaticMarkup(<ClassworkTable rows={[]} files={[]} />)).toContain("Nothing on this class");
  });
});

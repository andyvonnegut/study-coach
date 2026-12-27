import { renderToStaticMarkup as render } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake: FakeDb;
let path = "/parent";
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ timezone: "America/New_York" }), DEFAULT_PREFS: {} }));
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ refresh() {} }), redirect: (url: string) => { throw new Error(url); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { ParentNav } from "@/app/parent/ParentNav";
import Assignment from "@/app/parent/homework/[id]/page";
import Homework from "@/app/parent/homework/page";
import Curriculum from "@/app/parent/curriculum/page";
import { deleteAssignment, linkGradebook, setHomeworkMark } from "@/app/parent/actions";
import { entryKey } from "@/lib/aspen/link";

const id = "7138810d-020b-486b-862e-7acfe995d666";
const detail = async () => render(await Assignment({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ class: "c" }) }));
beforeEach(() => {
  fake = new FakeDb();
  fake.seed("classes", [{ id: "c", name: "Art" }]);
});

it.each([
  ["/parent", "Today", ""],
  ["/parent/homework/a", "Schoolwork", "Curriculum"],
  ["/parent/curriculum", "Schoolwork", "Classwork"],
  ["/parent/classwork", "Schoolwork", "Curriculum"],
  ["/parent/sets/q", "Schoolwork", "Add"],
  ["/parent/classes/c", "Schoolwork", "Homework"],
  ["/parent/reports/c", "Progress", "Reports"],
  ["/parent/email", "More", "Settings"],
])("highlights the section and keeps the tools visible at %s", (url, section, tool) => {
  path = url;
  const html = render(<ParentNav />);
  const primary = html.split("</nav>")[0];
  expect(primary.match(/<a /g)).toHaveLength(4);
  expect(primary).toMatch(new RegExp(`aria-current="location"[^>]*>${section}<`));
  if (tool) expect(html).toContain(`>${tool}<`);
});

it("has Classwork as a tool of its own under Schoolwork, with how many items wait there", () => {
  path = "/parent/classwork";
  const html = render(<ParentNav review={3} />);
  expect(html).toMatch(/aria-current="page"[^>]*href="\/parent\/classwork">Classwork<span[^>]*>3<span class="sr-only"> to review/);
  expect(html).toMatch(/href="\/parent\/curriculum"[^>]*>Curriculum</);
  expect(render(<ParentNav />)).not.toContain("to review");
});

it("connects classwork and filtered homework to files, worksheet, feedback and related practice", async () => {
  fake.seed("assignments", [{ id, title: "Portrait", class_id: "c", classwork_id: "w", due_date: "2027-01-15" }]);
  fake.seed("classwork", [{ id: "w", title: "Portrait", class_id: "c", due_date: "2027-01-15", due_time: "15:00", first_seen: "2027-01-10", last_seen: "2027-01-10", classroom_status: "Assigned", source_url: "https://classroom.google.com/test",
    materials: [{ title: "Instructions", url: "https://example.com/instructions" }], submitted: [{ title: "Sketch", url: "https://example.com/sketch" }] }]);
  fake.seed("classwork_files", [{ id: "f", classwork_id: "w", url: "https://example.com/sketch" }]);
  fake.seed("homework_sheets", [{ id: "s", classwork_id: "w", status: "ready" }]);
  fake.seed("homework_questions", [{ sheet_id: "s", id: "q" }]);
  fake.seed("homework_answers", [{ question_id: "q", text: "Yes", checks: 1 }]);
  fake.seed("work_feedback", [{ classwork_id: "w", files: [], feedback: { summary: "Good shading", strengths: [], improve: [], unanswered: [] } }]);
  fake.seed("question_sets", [{ id: "practice", assignment_id: id, title: "Sketching", status: "ready" }]);
  const searchParams = Promise.resolve({ class: "c" });
  expect(render(await Homework({ searchParams }))).toContain(`/parent/homework/${id}?class=c`);
  expect(render(await Curriculum({ searchParams }))).toContain(`/parent/homework/${id}`);
  const html = await detail();
  for (const item of ["/parent/homework?class=c", "Jan 15 at 3:00 PM", "https://classroom.google.com/test", "Assigned", "Instructions", "Sketch", "/api/parent/classwork/file/f", "1 of 1 answered", "Good shading", "/parent/sets/practice", "Save correction"]) expect(html).toContain(item);
});

const missing = "M (Calculates as 0 Missing) 0.0 / 20.0 (0.0)";
const final = { course: "Art", title: "Portrait (final)", due: "2027-01-15", assigned: null, score: missing };
const sketchbook = { course: "Art", title: "Sketchbook check", due: "2027-01-10", assigned: null, score: "9/10 · 90%" };
const handedIn = (over = {}) => {
  fake.seed("profiles", [{ id: "kid", role: "student", timezone: "America/New_York" }]);
  fake.seed("aspen_gradebooks", [{ student_id: "kid", taken_at: "2027-01-16T12:00:00Z", items: [final, sketchbook] }]);
  fake.seed("assignments", [{ id, title: "Portrait", class_id: "c", classwork_id: "w", due_date: "2027-01-15", status: "submitted", classroom_status: "Turned in" }]);
  fake.seed("classwork", [{ id: "w", title: "Portrait", class_id: "c", due_date: "2027-01-15", first_seen: "2027-01-10", last_seen: "2027-01-10", classroom_status: "Turned in", turned_in_at: "2027-01-14T20:15:00Z", materials: [], submitted: [], ...over }]);
};

it("shows the parent what was handed in: the kept copy, when, the answer and the gradebook's score", async () => {
  const doc = "https://docs.google.com/document/d/DOC/edit";
  handedIn({ answer: "Cobalt blue", submitted: [{ title: "Sketch", kind: "Google Docs", url: doc }] });
  fake.rows("assignments")[0].gradebook = { course: "Art", title: final.title, due: final.due, score: missing, taken_at: "2027-01-16T12:00:00Z" };
  fake.seed("classwork_files", [{ id: "f", classwork_id: "w", url: doc, fetched_at: "2027-01-14T21:00:00Z", source_modified_at: "2027-01-14T20:00:00Z", latest_modified_at: "2027-01-15T09:00:00Z" }]);
  const html = await detail();
  for (const said of ["Submitted work", "Turned in Thu, Jan 14", "3:15 PM", "/api/parent/classwork/file/f", "copy from Thu, Jan 14", "changed since", "Cobalt blue", "Gradebook · Missing, 0/20", "counts as no credit", "Sketchbook check"]) expect(html).toContain(said);
  // the status is not something to type in for work Classroom reports on
  expect(html).not.toMatch(/<select[^>]*name="status"/);
  const list = render(await Homework({ searchParams: Promise.resolve({}) }));
  for (const said of [`/parent/homework/${id}#submitted`, "Turned in Thu, Jan 14", "Gradebook: Missing, 0/20", "Submitted"]) expect(list).toContain(said);
  expect(list).not.toContain("Missing or overdue");
});

it("says why there is no copy when the work was a form or nothing was attached", async () => {
  handedIn({ materials: [{ title: "Colour quiz", kind: "Google Forms", url: "https://docs.google.com/forms/d/e/FORM/viewform" }] });
  const form = await detail();
  expect(form).toContain("Answered in a Google Form");
  expect(form).toContain("https://docs.google.com/forms/d/e/FORM/viewform");
  fake.rows<{ materials: unknown[] }>("classwork")[0].materials = [];
  expect(await detail()).toContain("Nothing was attached in Classroom.");
});

it("lets a parent link the gradebook entry by hand, and the mark there then decides first", async () => {
  handedIn({ classroom_status: "Missing", turned_in_at: null });
  Object.assign(fake.rows("assignments")[0], { status: "missing", classroom_status: "Missing" });
  const form = new FormData();
  form.set("id", id);
  form.set("entry", entryKey(sketchbook));
  await linkGradebook(form);
  expect(fake.rows("assignments")[0]).toMatchObject({ status: "graded", gradebook: { title: "Sketchbook check", score: "9/10 · 90%" } });
  expect(await detail()).toContain("Gradebook · Sketchbook check · 9/10 · 90%");
  form.set("entry", "");
  await linkGradebook(form);
  expect(fake.rows("assignments")[0]).toMatchObject({ status: "missing", gradebook: null });
});

it("keeps imported work editable, marks and undoes in place and returns to Homework after deletion", async () => {
  fake.seed("assignments", [{ id, class_id: "c", title: "Draw", materials: ["Pencils"], source_import_ids: ["i"] }]);
  fake.seed("imports", [{ id: "i", source: "paste" }]);
  const html = await detail();
  for (const item of ["No due date", "Pencils", "Pasted text", "Mark done", 'name="detail"']) expect(html).toContain(item);
  const form = new FormData();
  form.set("id", id);
  form.set("mark", "parent_done");
  await setHomeworkMark(form);
  expect(await detail()).toContain("Undo");
  form.set("mark", "parent_undo");
  await setHomeworkMark(form);
  expect(await detail()).toContain("Mark done");
  form.set("detail", "1");
  await expect(deleteAssignment(form)).rejects.toThrow("/parent/homework");
  expect(fake.rows("assignments")).toHaveLength(0);
});

it("prioritizes tasks and changes while keeping uncertain materials available", async () => {
  const { default: Review } = await import("@/app/parent/classwork/page");
  fake.seed("schoolwork_items", ["material","assignment","update"].map(kind=>({
    id:kind, class_id:"c", state:"review", doc:{kind,title:"Check "+kind,topics:[],requirements:[]}
  })));
  const html=render(await Review({searchParams:Promise.resolve({focus:"tasks"})}));
  expect(html).toContain(">Classwork</h1>");
  expect(html).not.toContain("classwork/review");
  expect(html).toContain("Tasks and changes (2)");
  expect(html).toContain("Check assignment");
  expect(html).toContain("Check update");
  expect(html).not.toContain("Check material");
  expect(render(await Review({searchParams:Promise.resolve({})}))).toContain("Check material");
});

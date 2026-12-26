import { renderToStaticMarkup as render } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake: FakeDb;
let path = "/parent";
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ timezone: "America/New_York" }), DEFAULT_PREFS: {} }));
vi.mock("next/navigation", () => ({ usePathname: () => path, redirect: (url: string) => { throw new Error(url); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { ParentNav } from "@/app/parent/ParentNav";
import Assignment from "@/app/parent/homework/[id]/page";
import Homework from "@/app/parent/homework/page";
import Classwork from "@/app/parent/classwork/page";
import { deleteAssignment, setHomeworkMark } from "@/app/parent/actions";

const id = "7138810d-020b-486b-862e-7acfe995d666";
const detail = async () => render(await Assignment({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ class: "c" }) }));
beforeEach(() => {
  fake = new FakeDb();
  fake.seed("classes", [{ id: "c", name: "Art" }]);
});

it.each([
  ["/parent", "Today", ""],
  ["/parent/homework/a", "Schoolwork", "Classwork"],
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
  expect(render(await Classwork({ searchParams }))).toContain(`/parent/homework/${id}`);
  const html = await detail();
  for (const item of ["/parent/homework?class=c", "Jan 15 at 3:00 PM", "https://classroom.google.com/test", "Assigned", "Instructions", "Sketch", "/api/parent/classwork/file/f", "1 of 1 answered", "Good shading", "/parent/sets/practice", "Save correction"]) expect(html).toContain(item);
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
  const { default: Review } = await import("@/app/parent/classwork/review/page");
  fake.seed("schoolwork_items", ["material","assignment","update"].map(kind=>({
    id:kind, class_id:"c", state:"review", doc:{kind,title:"Check "+kind,topics:[],requirements:[]}
  })));
  const html=render(await Review({searchParams:Promise.resolve({focus:"tasks"})}));
  expect(html).toContain("Tasks and changes (2)");
  expect(html).toContain("Check assignment");
  expect(html).toContain("Check update");
  expect(html).not.toContain("Check material");
  expect(render(await Review({searchParams:Promise.resolve({})}))).toContain("Check material");
});

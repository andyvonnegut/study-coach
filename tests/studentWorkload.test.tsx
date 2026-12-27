import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
const profile = { id: "kid", timezone: "America/New_York" };
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/auth", () => ({ requirePage: async () => profile }));
import { studentWorkload } from "@/lib/student/workload";
import StudentHomework from "@/app/(student)/homework/page";

const now = new Date("2027-01-06T02:00:00Z");
const assignment = (id: string, due_date: string | null, extra = {}) => ({ id, dedupe_key: id, title: id, class_id: "eng", due_date, ...extra });
const item = (id: string, due_date: string | null, extra = {}) => ({ id, title: id, external_id: id, class_id: "eng", due_date, ...extra });

beforeEach(() => {
  fake = new FakeDb();
  fake.seed("classes", [{ id: "eng", name: "English" }]);
});

describe("Student workload", () => {
  it("distinguishes pending from confirmed, orders by local deadline, and only uses matching clock times", async () => {
    fake.seed("assignments", [
      assignment("later", "2027-01-05", { classwork_id: "moved" }),
      assignment("sooner", "2027-01-05", { classwork_id: "current" }),
      assignment("missing", null, { status: "missing" }),
      // old work marked done at home while Classroom still calls it missing: shown once more to be checked
      assignment("pending", "2026-12-01", { status: "missing", parent_mark: "done", classwork_id: "old" }),
      // a tick left in the app from before: Classroom decides, so this is still missing
      assignment("ticked", "2026-12-12", { status: "missing", student_done_at: now.toISOString() }),
      assignment("done", "2027-01-04", { status: "submitted", student_done_at: now.toISOString() }),
      assignment("dismissed", "2027-01-04", { parent_mark: "not_needed" }),
    ]);
    fake.seed("classwork", [item("current", "2027-01-05", { due_time: "22:30" }), item("moved", "2027-01-06", { due_time: "08:00" }), item("old", "2026-12-01", { classroom_status: "Missing" })]);
    const plan = await studentWorkload(profile, now);
    expect(plan.next?.id).toBe("sooner");
    expect(plan.due.map((t) => t.dueLabel)).toEqual(["Due today at 10:30 PM", "Due today"]);
    expect(plan.catchUp.map((t) => t.id)).toEqual(["missing", "ticked"]);
    expect(plan.pending.map((t) => t.id)).toEqual(["pending"]);
    expect(plan.closed).toHaveLength(2);
    expect(plan.win).toContain("1 assignment");
    expect(plan.stale).toBe(true);
  });

  it("merges old work and open sheets once, counts only the student's saved answers, and keeps document tasks visible", async () => {
    fake.seed("classroom_runs", [{ ok: true, received_at: now.toISOString() }]);
    fake.seed("classwork", [item("draft", "2026-12-01"), item("old", "2026-12-05"), item("open", null)]);
    fake.seed("assignments", [assignment("essay", "2026-12-01", { classwork_id: "draft" })]);
    fake.seed("homework_sheets", [{ id: "s", classwork_id: "draft", status: "ready" }, { id: "u", classwork_id: "open", status: "ready" }]);
    fake.seed("homework_questions", [{ id: "a", sheet_id: "s" }, { id: "b", sheet_id: "s" }, { id: "c", sheet_id: "s", in_doc_only: true }]);
    fake.seed("homework_answers", [{ student_id: "kid", question_id: "a", text: "Draft" }, { student_id: "other", question_id: "b", text: "Other" }]);
    const plan = await studentWorkload(profile, now);
    expect(plan.stale).toBe(false);
    expect(plan.catchUp.map((t) => t.title)).toEqual(["essay", "old"]);
    expect(plan.next?.href).toBe("/homework/work/s#resume");
    expect(plan.next?.progress).toContain("1 of 2 written answers saved · 1 task in your document");
    expect(plan.undated.map((t) => t.title)).toEqual(["open"]);
    expect(plan.next?.ready).toBe(false);
  });

  it("keeps missing-only work visible without an all-clear, and gives the student no way to mark it done", async () => {
    fake.seed("assignments", [assignment("outstanding", null, { status: "missing" }), assignment("paper", null, { student_done_at: now.toISOString() })]);
    fake.seed("question_sets", [{ id: "p", assignment_id: "outstanding", status: "ready" }]);
    const html = renderToStaticMarkup(await StudentHomework());
    expect(html).toContain("Help me start");
    expect(html).toContain("/practice/start?set=p");
    expect(html).toContain("/lessons?class=eng");
    expect(html).toContain("Catch up");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Awaiting confirmation");
    expect(html).not.toContain(">Undo<");
    expect(html).not.toContain("I turned it in");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("caught up on tracked homework");
  });
});

it("shows undated paper work with its checklist and original teacher evidence",async()=>{
  const schoolwork={id:"i",kind:"assignment",state:"active",mode:"paper",requirements:["Use a ruler"]};
  fake.seed("assignments",[assignment("measure",null,{schoolwork})]);
  fake.seed("classwork",[item("stream",null,{kind:"announcement"})]);
  fake.seed("schoolwork_items",[{id:"i",state:"active",doc:schoolwork}]);
  fake.seed("schoolwork_extractions",[{id:"x",classwork_id:"stream"}]);
  fake.seed("schoolwork_sources",[{item_id:"i",extraction_id:"x",position:0,evidence:{evidence:"Bring your diagram"}}]);
  const html=renderToStaticMarkup(await StudentHomework());
  expect(html).toContain("Use a ruler");
  expect(html).toContain("Bring your diagram");
  expect(html).not.toContain("Finished on paper");
  expect(html).not.toContain("<form");
});

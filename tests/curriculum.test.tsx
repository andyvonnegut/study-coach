import { renderToStaticMarkup as render } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));
const callStructured = vi.fn();
vi.mock("@/lib/llm", () => ({ callStructured: (...a: unknown[]) => callStructured(...a), streamWithTool: vi.fn(), modelFor: (tier: string) => `mock-${tier}`, getLlmStatus: async () => null, spentThisMonthUsd: async () => 0 }));
vi.mock("@/lib/classroom/review", async (original) => ({
  ...(await original<typeof import("@/lib/classroom/review")>()),
  attachmentBlocks: async (files: { file: { title: string } }[], opts: { labels?: string[] } = {}) => ({ blocks: files.map((f, i) => ({ type: "text", text: `FILE ${opts.labels?.[i] ?? f.file.title}` })), sent: files, unreadable: [] }),
}));
vi.mock("@/lib/auth", () => ({ requirePage: async () => ({ id: "parent", timezone: "America/New_York" }), DEFAULT_PREFS: {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/parent/curriculum", useRouter: () => ({ refresh() {} }), redirect: (url: string) => { throw new Error(url); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import Curriculum from "@/app/parent/curriculum/page";
import { curriculumStep, fingerprint, nextBatch, loadCourse, settleChapter } from "@/lib/curriculum/notes";
import { curriculum, latest, spanLabel } from "@/lib/curriculum/view";
import { LlmError } from "@/lib/llm-errors";
import type { ClassworkFileRow, ClassworkRow, CurriculumNoteRow } from "@/lib/types";

/** Made-up classes and posts throughout. */
const post = (id: string, over: Partial<ClassworkRow> = {}): ClassworkRow =>
  ({
    id, class_id: "alg", external_id: id, kind: "assignment", topic: "Unit 3", position: 0, title: `${id} Notes`, description: "", posted_date: "2027-01-12", edited_date: null, due_date: null,
    classroom_status: null, grade: null, points: null, materials: [], submitted: [], category: "lesson", category_locked: false, optional: false, source_url: `https://classroom.example/${id}`,
    source_updated_at: null, removed_at: null, first_seen: "2027-01-12", last_seen: "2027-01-20", created_at: "", updated_at: "", ...over,
  }) as ClassworkRow;
const photoOf = (id: string, n = 1) => ({ title: `board ${id}-${n}.jpg`, kind: "Image", url: `https://drive.example/file/d/${id}${n}/view` });
const copy = (id: string, n = 1, over: Partial<ClassworkFileRow> = {}): ClassworkFileRow =>
  ({ id: `f-${id}-${n}`, classwork_id: id, url: photoOf(id, n).url, title: photoOf(id, n).title, storage_path: `classwork/alg/${id}/${n}`, content_type: "image/jpeg", bytes: 400_000, fetched_at: "2027-01-13T10:00:00Z", ...over }) as ClassworkFileRow;
const note = (id: string, over: Partial<CurriculumNoteRow> = {}): CurriculumNoteRow =>
  ({ classwork_id: id, fingerprint: "x", chapter: "Unit 3: Fractions", section: `Section ${id}`, summary: `Summary of ${id}.`, activity: "notes", files_read: 0, model: null, prompt_version: null, created_at: "", ...over });

type Call = { purpose: string; tier: string; content: string | { type: string; text: string }[] };
const sentText = (call: Call) => (typeof call.content === "string" ? call.content : call.content.map((b) => b.text).join("\n"));
const posts = (call: Call) => JSON.parse(sentText(call).match(/<import>\n([\s\S]*)\n<\/import>/)![1]) as { number: number; title: string; classroom_topic: string | null; files_shown: number }[];
/** A model that names the chapter after the Classroom topic and the section after the title. */
const reply = (call: Call) => ({ notes: posts(call).map((p) => ({ number: p.number, chapter: p.classroom_topic ? `${p.classroom_topic}: Fractions` : null, section: p.title.replace(/ Notes$/, ""), summary: `The class worked on ${p.title}.`, activity: "notes" })) });
const ctx = (over: Partial<{ outOfTime: () => boolean }> = {}) => ({ outOfTime: () => false, blockIfFatal: (e: unknown) => e instanceof LlmError && e.code === "out_of_credit", ...over });
const notes = () => fake.rows<CurriculumNoteRow>("curriculum_notes");

beforeEach(() => {
  fake = new FakeDb();
  fake.seed("classes", [{ id: "alg", name: "Algebra 1", subject: "Math" }]);
  callStructured.mockReset();
  callStructured.mockImplementation(async (call: Call) => reply(call));
});

describe("laying a class out", () => {
  const rows = [
    post("a", { posted_date: "2027-01-12", position: 2 }),
    post("b", { posted_date: "2027-01-12", position: 1 }),
    post("c", { posted_date: "2027-01-14" }),
    post("old", { topic: "Unit 2", posted_date: "2026-12-01" }),
    post("supplies", { kind: "announcement", topic: "Announcements", title: "Bring a calculator", description: "Bring a calculator", posted_date: "2027-01-15" }),
  ];
  const written = new Map([note("a"), note("b"), note("c"), note("old", { chapter: "Unit 2: Decimals" }), note("supplies", { chapter: null, activity: "notice" })].map((n) => [n.classwork_id, n]));

  it("puts the newest chapter first, days newest first under it, and class business last", () => {
    const chapters = curriculum(rows, written);
    expect(chapters.map((c) => c.title)).toEqual(["Unit 3: Fractions", "Unit 2: Decimals", null]);
    expect(chapters[0].days.map((d) => [d.day, d.entries.map((e) => e.row.id)])).toEqual([["2027-01-14", ["c"]], ["2027-01-12", ["b", "a"]]]);
    expect(chapters[0]).toMatchObject({ first: "2027-01-12", last: "2027-01-14", posts: 3 });
    expect(spanLabel(chapters[0], "2027-01-20")).toBe("Jan 12 – Jan 14");
    expect(spanLabel(chapters[1], "2027-01-20")).toBe("Dec 1, 2026");
  });

  it("shows a post that has no note yet under its Classroom unit, in the teacher's words", () => {
    const chapters = curriculum([post("n", { description: "Finish examples 1 to 4" }), post("s", { kind: "announcement", topic: "Announcements", title: "Hello", description: "Hello" })], new Map());
    expect(chapters.map((c) => c.title)).toEqual(["Unit 3", null]);
    expect(chapters[0].days[0].entries[0]).toMatchObject({ section: "n Notes", summary: "Finish examples 1 to 4", note: null });
    expect(chapters[1].days[0].entries[0].summary).toBe("");
  });

  it("keeps only the latest class days for the page that lists every class", () => {
    const short = latest(curriculum(rows, written), 2);
    expect(short.map((c) => [c.title, c.days.map((d) => d.day)])).toEqual([["Unit 3: Fractions", ["2027-01-14", "2027-01-12"]]]);
  });
});

describe("writing the notes", () => {
  it("reads a post once with its files and again only when its words or files change", async () => {
    const row = post("3.1", { materials: [photoOf("3.1")] });
    fake.seed("classwork", [row]);
    fake.seed("classwork_files", [copy("3.1")]);
    const first = await curriculumStep(ctx());
    expect(first.counts).toMatchObject({ written: 1, text_only: 0, left: 0 });
    expect(first.more).toBe(false);
    const call = callStructured.mock.calls[0][0] as Call;
    expect(call).toMatchObject({ purpose: "curriculum", tier: "tutor" });
    expect(sentText(call)).toContain('FILE Post 1, file "board 3.1-1.jpg"');
    expect(posts(call)[0]).toMatchObject({ title: "3.1 Notes", classroom_topic: "Unit 3", files_shown: 1 });
    expect(notes()[0]).toMatchObject({ classwork_id: "3.1", chapter: "Unit 3: Fractions", section: "3.1", files_read: 1, model: "mock-tutor" });

    await curriculumStep(ctx());
    expect(callStructured).toHaveBeenCalledTimes(1);

    const before = fingerprint(row, [copy("3.1")]);
    expect(fingerprint(row, [copy("3.1", 1, { fetched_at: "2027-01-15T10:00:00Z" })])).not.toBe(before);
    expect(fingerprint({ ...row, classroom_status: "Turned in", grade: "5/5" }, [copy("3.1")])).toBe(before);
    fake.rows<ClassworkRow>("classwork")[0].description = "Now with examples 5 and 6";
    await curriculumStep(ctx());
    expect(callStructured).toHaveBeenCalledTimes(2);
    expect(notes()).toHaveLength(1);
  });

  it("files every post of a Classroom unit under one chapter name, and announcements under a name already in use", async () => {
    fake.seed("classwork", [post("3.1", { posted_date: "2027-01-11" })]);
    await curriculumStep(ctx());
    fake.seed("classwork", [post("3.2", { posted_date: "2027-01-12" }), post("out", { kind: "announcement", topic: "Announcements", title: "Today you will finish 3.2", description: "Today you will finish 3.2", posted_date: "2027-01-13" })]);
    callStructured.mockImplementation(async (call: Call) => ({ notes: posts(call).map((p) => ({ number: p.number, chapter: p.classroom_topic ? "Unit 3 - All About Fractions" : "unit 3:  fractions", section: p.title, summary: "Common denominators.", activity: "classwork" })) }));
    await curriculumStep(ctx());
    expect(sentText(callStructured.mock.calls[1][0] as Call)).toContain("- Unit 3: Fractions");
    expect(new Set(notes().map((n) => n.chapter))).toEqual(new Set(["Unit 3: Fractions"]));
    // a unit the model gives no name to keeps its Classroom heading; class business keeps none
    const course = { chapters: [], byTopic: new Map<string, string>() };
    expect(settleChapter(course, { kind: "material", topic: "Classroom Materials" }, null)).toBe("Classroom Materials");
    expect(settleChapter(course, { kind: "announcement", topic: "Announcements" }, null)).toBeNull();
  });

  it("reads posts with files a few at a time and posts with only words together", async () => {
    fake.seed("classwork", [
      ...Array.from({ length: 6 }, (_, i) => post(`p${i}`, { posted_date: `2027-01-${10 + i}`, materials: [photoOf(`p${i}`, 1), photoOf(`p${i}`, 2), photoOf(`p${i}`, 3), photoOf(`p${i}`, 4)] })),
      ...Array.from({ length: 3 }, (_, i) => post(`w${i}`, { posted_date: "2027-01-05", description: "Read pages 10 to 20" })),
    ]);
    fake.seed("classwork_files", Array.from({ length: 6 }, (_, i) => [1, 2, 3, 4].map((n) => copy(`p${i}`, n))).flat());
    const course = await loadCourse({ id: "alg", name: "Algebra 1", subject: null });
    const batch = nextBatch(course);
    expect(batch.map((j) => j.row.id)).toEqual(["p5", "p4", "p3", "p2"]);
    expect(batch[0].files).toHaveLength(3);
    const r = await curriculumStep(ctx());
    expect(r.counts.written).toBe(9);
    expect(callStructured.mock.calls.map((c) => posts(c[0] as Call).length)).toEqual([4, 2, 3]);
  });

  it("writes a post from its words when its files cannot be read, without holding up the others", async () => {
    fake.seed("classwork", [post("good", { posted_date: "2027-01-12", materials: [photoOf("good")] }), post("bad", { posted_date: "2027-01-11", materials: [photoOf("bad")] })]);
    fake.seed("classwork_files", [copy("good"), copy("bad")]);
    callStructured.mockImplementation(async (call: Call) => {
      if (sentText(call).includes("board bad-1.jpg\"")) throw new LlmError("bad_request", "document has too many pages");
      return reply(call);
    });
    const r = await curriculumStep(ctx());
    expect(r.counts).toMatchObject({ written: 2, text_only: 1, left: 0 });
    expect(notes().find((n) => n.classwork_id === "good")!.files_read).toBe(1);
    expect(notes().find((n) => n.classwork_id === "bad")!.files_read).toBe(0);
  });

  it("stores nothing and stops when the account is out of credit, and waits when the service is busy", async () => {
    fake.seed("classwork", [post("3.1", { materials: [photoOf("3.1")] })]);
    fake.seed("classwork_files", [copy("3.1")]);
    callStructured.mockRejectedValue(new LlmError("overloaded", "busy", true));
    const busy = await curriculumStep(ctx());
    expect(busy).toMatchObject({ more: true, counts: { written: 0, left: 1 } });
    expect(busy.errors[0]).toContain("Algebra 1");
    callStructured.mockRejectedValue(new LlmError("out_of_credit", "no credit"));
    const broke = await curriculumStep(ctx());
    expect(broke.errors).toEqual([]);
    expect(notes()).toHaveLength(0);
  });

  it("stops at the month's limit for summaries and when the run is out of time", async () => {
    fake.seed("classwork", [post("3.1")]);
    const late = await curriculumStep(ctx({ outOfTime: () => true }));
    expect(late).toMatchObject({ more: true, counts: { written: 0, left: 1 } });
    fake.seed("llm_usage", [{ purpose: "curriculum", day: new Date().toISOString().slice(0, 10), cost_usd: 15 }]);
    const capped = await curriculumStep(ctx());
    expect(capped.more).toBe(false);
    expect(capped.errors[0]).toContain("CURRICULUM_MONTHLY_USD");
    expect(callStructured).not.toHaveBeenCalled();
  });

  it("leaves out posts the teacher took down", async () => {
    fake.seed("classwork", [post("gone", { removed_at: "2027-01-13T10:00:00Z" })]);
    expect((await curriculumStep(ctx())).counts).toMatchObject({ written: 0, left: 0 });
  });
});

describe("the Curriculum page", () => {
  const page = async (params: { class?: string } = { class: "alg" }) => render(await Curriculum({ searchParams: Promise.resolve(params) }));

  it("shows chapter, section, what the class did and what the teacher provided, newest first", async () => {
    fake.seed("classwork", [
      post("n1", { title: "3.1 Adding Fractions Notes", posted_date: "2027-01-11", materials: [photoOf("n1")] }),
      post("n2", { title: "3.2 Subtracting Fractions Notes", posted_date: "2027-01-12" }),
      post("m6", { topic: "Unit 2", title: "2-5 Notes", posted_date: "2026-12-11" }),
    ]);
    fake.seed("classwork_files", [copy("n1")]);
    fake.seed("curriculum_notes", [
      note("n1", { section: "3.1 Adding fractions", summary: "Find a common denominator, then add the numerators." }),
      note("n2", { section: "3.2 Subtracting fractions", summary: "Find a common denominator, then subtract." }),
      note("m6", { chapter: "Unit 2: Decimals", section: "2-5 Comparing decimals" }),
    ]);
    const whole = await page();
    // the panel for assigning practice lists lessons too: this is about the curriculum beside it
    const html = whole.replace(/<aside[\s\S]*<\/aside>/, "");
    expect(html.length).toBeLessThan(whole.length);
    for (const said of ["Curriculum", "Unit 3: Fractions", "3.2 Subtracting fractions", "Find a common denominator, then add the numerators.", 'href="https://classroom.example/n1"', '<img src="/api/parent/classwork/file/f-n1-1"', "Unit 2: Decimals", "Tue, Jan 12"]) expect(html).toContain(said);
    // the year shows only when it is not this one
    expect(html).toMatch(/Jan 11(, 2027)? – Jan 12(, 2027)? · 2 posts/);
    expect(html.indexOf("3.2 Subtracting")).toBeLessThan(html.indexOf("3.1 Adding"));
    expect(html.indexOf("Unit 3:")).toBeLessThan(html.indexOf("Unit 2:"));
    for (const gone of ["Assignments", "Class days", "tab=", "Needs review"]) expect(html).not.toContain(gone);
    expect(html).toContain('href="/parent/curriculum?class=alg"');
    expect(html).not.toContain("no summary yet");
  });

  it("shows an assignment as a link to Classroom with what it covers, and leaves its status, grade and hand-in to Homework", async () => {
    fake.seed("classwork", [post("hw", { category: "assignment", topic: null, title: "Ch 4 questions", due_date: "2027-01-15", classroom_status: "Missing", grade: "3/10", submitted: [{ title: "My answers", kind: "Google Docs", url: "https://docs.example/mine" }] })]);
    fake.seed("assignments", [{ id: "a1", class_id: "alg", classwork_id: "hw", title: "Ch 4 questions", due_date: "2027-01-15", dedupe_key: "hw" }]);
    fake.seed("curriculum_notes", [note("hw", { chapter: "A Made-Up Novel", section: "Chapter 4: The Storm", summary: "The ship is caught in a storm; questions on the chapter.", activity: "assignment" })]);
    fake.seed("work_feedback", [{ classwork_id: "hw", files: [], feedback: { summary: "Thin answers", strengths: [], improve: [], unanswered: [] } }]);
    const html = await page();
    for (const said of ["A Made-Up Novel", "Chapter 4: The Storm", "The ship is caught in a storm", 'href="https://classroom.example/hw"', "due Jan 15", "/parent/homework/a1", "In Homework", "Assignment"]) expect(html).toContain(said);
    for (const gone of ["Missing", "3/10", "My answers", "Thin answers"]) expect(html).not.toContain(gone);
  });

  it("keeps what was handed in on a post that is not homework, and offers to write missing summaries", async () => {
    fake.seed("classes", [{ id: "club", name: "Chess Club", active: false }]);
    fake.seed("classwork", [
      post("warm", { title: "Warm up", description: "Do the first three", classroom_status: "Turned in", submitted: [{ title: "My warm up", kind: "Image", url: "https://drive.example/mine" }] }),
      post("meet", { class_id: "club", kind: "announcement", topic: "Announcements", title: "We meet Thursday", description: "We meet Thursday" }),
    ]);
    fake.seed("work_feedback", [{ classwork_id: "warm", files: [], feedback: { summary: "Clear working", strengths: [], improve: [], unanswered: [] } }]);
    const html = await page({});
    for (const said of ["2 posts have no summary yet", "Summarize now", "Do the first three", "My warm up", "Turned in", "Clear working", "Other Classroom spaces", "Chess Club", "We meet Thursday", "Whole curriculum (1 post)"]) expect(html).toContain(said);
  });

  it("offers, beside the curriculum, the lessons practice can be made from, under the same chapters, and what is assigned", async () => {
    const words = "Find a common denominator first, then add the numerators and simplify the result. Work through examples one to six in the packet.";
    fake.seed("profiles", [{ id: "kid", role: "student", timezone: "America/New_York" }]);
    fake.seed("classes", [{ id: "club", name: "Chess Club", active: false }]);
    fake.seed("classwork", [
      post("n1", { title: "3.1 Adding Fractions Notes", materials: [photoOf("n1")] }),
      post("n2", { title: "3.2 Subtracting Fractions Notes", description: words }),
      post("bare", { title: "3.3 Notes" }),
      post("hw", { category: "assignment", title: "3.1 Homework", materials: [photoOf("hw")] }),
      post("open", { class_id: "club", title: "Openings", description: words }),
    ]);
    fake.seed("classwork_files", [copy("n1"), copy("hw")]);
    fake.seed("curriculum_notes", [note("n1", { section: "3.1 Adding fractions" }), note("n2", { section: "3.2 Subtracting fractions" })]);
    fake.seed("question_sets", [{ id: "s1", class_id: "alg", kind: "lesson", title: "Practice: 3.1 Adding Fractions Notes", status: "ready", plan_key: "lesson:n1", build: { size: 10, parts: 1, est_usd: 0.8, written: true } }]);
    fake.seed("question_set_lessons", [{ set_id: "s1", classwork_id: "n1" }]);
    fake.seed("practice_assignments", [{ id: "pa1", set_id: "s1", student_id: "kid", assigned_by: "parent", due_date: "2099-01-05" }]);

    const html = await page({});
    const panel = html.match(/<aside[\s\S]*<\/aside>/)![0];
    for (const said of ["Assign practice", "Pick for me", "Create Practice", "Algebra 1", "Unit 3: Fractions", "3.1 Adding fractions", "3.2 Subtracting fractions", 'type="date"']) expect(panel).toContain(said);
    // nothing to practise from, homework, and a class that is switched off
    for (const gone of ["3.3 Notes", "3.1 Homework", "Chess Club", "Openings"]) expect(panel).not.toContain(gone);
    expect(panel.match(/type="checkbox"/g)).toHaveLength(3); // the chapter and its two lessons
    for (const said of ["Assigned", 'href="/parent/sets/s1"', "Practice: 3.1 Adding Fractions Notes", "Due Mon, Jan 5", "ready", "Unassign"]) expect(panel).toContain(said);
    // the page gets the room for it
    expect(html).toContain("data-wide");
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { authored, mustImpl, noAnswer, verifierSays } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));
const callStructured = vi.fn();
vi.mock("@/lib/llm", () => ({ callStructured: (...a: unknown[]) => callStructured(...a), streamWithTool: vi.fn(), modelFor: (tier: string) => `mock-${tier}`, getLlmStatus: async () => null, spentThisMonthUsd: async () => 0 }));
vi.mock("@/lib/classroom/review", async (original) => ({
  ...(await original<typeof import("@/lib/classroom/review")>()),
  attachmentBlocks: async (files: { file: { title: string } }[], opts: { labels?: string[] } = {}) => ({ blocks: files.map((f, i) => ({ type: "text", text: `FILE ${f.file.title}${opts.labels ? ` LABEL ${opts.labels[i]}` : ""}` })), sent: files, unreadable: [] }),
}));
vi.mock("@/app/(student)/lessons/actions", () => ({ makePractice: async () => {} }));

import { MakePractice, SetAction } from "@/components/practice/SetAction";
import { LlmError } from "@/lib/llm-errors";
import { planLessonSets } from "@/lib/pipeline/plan";
import { authorStep, noteFailure } from "@/lib/pipeline/steps/author";
import { planStep } from "@/lib/pipeline/steps/plan";
import type { StepContext } from "@/lib/pipeline/types";
import { buildSet, kickAwaiting, mayContinue, setsAwaiting } from "@/lib/practice/build";
import { CLAIM_MS } from "@/lib/practice/claim";
import { canPractise, selectionKey, setTitle, sizeFor, splitParts } from "@/lib/practice/lessons";
import { byLesson, library, setsFor } from "@/lib/practice/library";
import { allowance, spentOn } from "@/lib/practice/limit";
import { ensureOutlines } from "@/lib/practice/outline";
import { LIMIT_MESSAGE, requestSet } from "@/lib/practice/request";
import { authorPrompt } from "@/lib/prompts";
import type { ClassworkFileRow, ClassworkRow, Profile, QuestionRow, QuestionSetRow } from "@/lib/types";

/** Made-up lessons throughout. No real names, classes or ids. */
const DAY = "2027-02-10";
const KID = "kid-1";
const student = { id: KID, email: "kid@example.com", role: "student", display_name: "Sam", timezone: "America/New_York", reminder_prefs: {}, grade_level: 8 } as Profile;

const lesson = (n: number, over: Partial<ClassworkRow> = {}): ClassworkRow =>
  ({
    id: `L${n}`, class_id: "c1", external_id: `e${n}`, kind: "assignment", topic: `Unit ${Math.ceil(n / 3)}`, position: 100 - n, title: `Lesson ${n} notes`, description: "", posted_date: `2027-01-${String(n).padStart(2, "0")}`,
    edited_date: null, due_date: null, classroom_status: "Assigned", grade: null, points: null, materials: [{ title: `board ${n}.jpg`, url: `https://drive.example/file/d/F${n}/view`, kind: "Image" }], submitted: [],
    category: "lesson", category_locked: false, optional: false, source_url: null, source_updated_at: null, first_seen: `2027-01-${String(n).padStart(2, "0")}T12:00:00Z`, removed_at: null, ...over,
  }) as ClassworkRow;
const photo = (n: number, over: Partial<ClassworkFileRow> = {}): ClassworkFileRow =>
  ({ id: `f${n}`, classwork_id: `L${n}`, url: `https://drive.example/file/d/F${n}/view`, title: `board ${n}.jpg`, storage_path: `classwork/c1/L${n}/a`, content_type: "image/jpeg", bytes: 400_000, fetched_at: "2027-01-20T10:00:00Z", reviewed_at: null, ...over }) as ClassworkFileRow;

/** Ten correct questions (eight main, two spare) the fake checker can look up by their tag. */
const questionsFor = (tag: string) =>
  Array.from({ length: 10 }, (_, i) =>
    authored({
      prompt: `Solve $x + ${i + 1} \\le ${2 * i + 5}$. (item ${tag}-${i + 1})`,
      answer: { ...noAnswer, expression: `x <= ${i + 4}` },
      accepted_forms: [],
      common_wrong: [{ answer: `x >= ${i + 4}`, misconception: "flipped the sign" }],
      hints: ["What is being added to x?", "Undo the addition on both sides.", "Subtract the same number from each side and keep the symbol as it is."],
      difficulty: Math.min(5, 1 + Math.floor(i / 2)),
      is_spare: i >= 8,
    }),
  );

let authorCalls = 0;
let failAuthor: (call: { content: unknown }) => boolean = () => false;
function fakeModel(call: { purpose: string; content: unknown; setId?: string }) {
  const sent = JSON.stringify(call.content);
  switch (call.purpose) {
    case "lesson-outline":
      return { taught: "How to solve and graph inequalities.", skills: [{ name: "Solve inequalities", what: "Solve a one-variable inequality" }], example_types: ["solve and graph"], vocabulary: ["inequality"] };
    case "author": {
      authorCalls++;
      if (failAuthor(call)) throw new Error("writer fell over");
      return { understood: true, parent_note: null, skills: [{ name: "Solve inequalities", description: "", prerequisites: [] }], questions: questionsFor(`a${authorCalls}`) };
    }
    case "verify": {
      const n = Number(/\(item a\d+-(\d+)\)/.exec(sent)?.[1]);
      return verifierSays({ answer: { ...noAnswer, expression: `x <= ${n + 3}` } });
    }
    default:
      throw new Error(`unexpected model call: ${call.purpose}`);
  }
}

const sets = () => fake.rows<QuestionSetRow>("question_sets");
const questions = (setId: string) => fake.rows<QuestionRow>("questions").filter((q) => q.set_id === setId).sort((a, b) => a.position - b.position);
const calls = (purpose: string) => callStructured.mock.calls.map((c) => c[0] as { purpose: string; content: unknown; setId?: string }).filter((c) => c.purpose === purpose);
const ctx = (over: Partial<StepContext> = {}): StepContext => ({ today: DAY, timezone: "America/New_York", studentId: KID, gradeLevel: 8, outOfTime: () => false, blocked: null, blockIfFatal: () => false, ...over });

async function seed(count: number) {
  await fake.from("profiles").insert(student);
  await fake.from("classes").insert({ id: "c1", name: "Maths 8", active: true });
  for (let n = 1; n <= count; n++) {
    await fake.from("classwork").insert(lesson(n));
    await fake.from("classwork_files").insert(photo(n));
  }
}

beforeEach(() => {
  fake = new FakeDb();
  fake.rows<Record<string, unknown>>("settings")[0].asked_sets_daily_usd = 4;
  authorCalls = 0;
  failAuthor = () => false;
  callStructured.mockReset();
  callStructured.mockImplementation(async (call) => fakeModel(call));
  vi.stubEnv("CRON_SECRET", "test-secret");
});

describe("rules for practice made from lessons", () => {
  it("scales a review with the number of lessons picked", () => {
    expect(sizeFor(1)).toMatchObject({ size: 10, parts: 1 });
    expect(sizeFor(3)).toMatchObject({ size: 10, parts: 1 });
    expect(sizeFor(4)).toMatchObject({ size: 20, parts: 2 });
    expect(sizeFor(10)).toMatchObject({ size: 20, parts: 2 });
    expect(sizeFor(11)).toMatchObject({ size: 30, parts: 3 });
    expect(sizeFor(1).est_usd).toBeCloseTo(0.8);
    expect(sizeFor(5).est_usd).toBeCloseTo(1.2);
    expect(sizeFor(11).est_usd).toBeCloseTo(1.8);
  });

  it("splits lessons into shares that keep their order and lose none", () => {
    const parts = splitParts([1, 2, 3, 4, 5, 6, 7], 3);
    expect(parts.flat()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(parts.every((p) => p.length >= 2)).toBe(true);
  });

  it("gives the same key for the same lessons in any order, and a different one for a different choice", () => {
    expect(selectionKey(["L1"])).toBe("lesson:L1");
    expect(selectionKey(["L2", "L1"])).toBe(selectionKey(["L1", "L2", "L1"]));
    expect(selectionKey(["L1", "L2"])).not.toBe(selectionKey(["L1", "L3"]));
  });

  it("names a set after its lesson, or its units", () => {
    expect(setTitle([lesson(1)])).toBe("Practice: Lesson 1 notes");
    expect(setTitle([lesson(1), lesson(2), lesson(4)])).toBe("Review: Unit 1, Unit 2 (3 lessons)");
  });

  it("offers practice only where there is something to read", () => {
    expect(canPractise(lesson(1), [photo(1)])).toBe(true);
    expect(canPractise(lesson(1), [])).toBe(false); // the copy has not arrived
    expect(canPractise(lesson(1, { description: "Today we solved compound inequalities with 'and' and 'or', graphed each on a number line, and wrote the answers in interval form." }), [])).toBe(true);
    expect(canPractise(lesson(1, { kind: "announcement" }), [photo(1)])).toBe(false);
    expect(canPractise(lesson(1, { category: "resource" }), [photo(1)])).toBe(false);
    expect(canPractise(lesson(1, { category: "practice" }), [photo(1)])).toBe(true);
    expect(canPractise(lesson(1), [photo(1, { content_type: "video/mp4" })])).toBe(false);
  });
});

describe("a set for each new lesson", () => {
  const plan = (over: Partial<Parameters<typeof planLessonSets>[0]> = {}) =>
    planLessonSets({ today: DAY, from: "2027-02-01", activeClassIds: ["c1"], lessons: [], files: [], waitingForFiles: new Set(), existingKeys: new Set(), ...over });
  const fresh = lesson(40, { first_seen: "2027-02-09T13:00:00Z", posted_date: "2027-02-09" });

  it("plans one for a lesson first read after the start day, and not a second time", () => {
    const planned = plan({ lessons: [fresh], files: [photo(40)] });
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ plan_key: "lesson:L40", kind: "lesson", lesson_id: "L40", title: "Practice: Lesson 40 notes", build: { size: 10, parts: 1 } });
    expect(plan({ lessons: [fresh], files: [photo(40)], existingKeys: new Set(["lesson:L40"]) })).toHaveLength(0);
  });

  it("leaves older lessons, announcements, assignments and switched-off classes alone", () => {
    expect(plan({ lessons: [lesson(5)], files: [photo(5)] })).toHaveLength(0);
    expect(plan({ lessons: [{ ...fresh, kind: "announcement" }], files: [photo(40)] })).toHaveLength(0);
    expect(plan({ lessons: [{ ...fresh, category: "assignment" }], files: [photo(40)] })).toHaveLength(0);
    expect(plan({ lessons: [fresh], files: [photo(40)], activeClassIds: [] })).toHaveLength(0);
  });

  it("waits for a lesson's files to be copied, but not for ever", () => {
    expect(plan({ lessons: [fresh], files: [photo(40)], waitingForFiles: new Set(["L40"]) })).toHaveLength(0);
    expect(plan({ lessons: [fresh], files: [photo(40)], waitingForFiles: new Set(["L40"]), today: "2027-02-11" })).toHaveLength(1);
    expect(plan({ lessons: [fresh], files: [] })).toHaveLength(0); // nothing to read at all
  });

  it("the plan step stores the set with its lesson, once", async () => {
    await seed(0);
    fake.rows<Record<string, unknown>>("settings")[0].lesson_sets_from = "2027-02-01";
    await fake.from("classwork").insert(lesson(40, { first_seen: "2027-02-09T13:00:00Z" }));
    await fake.from("classwork_files").insert(photo(40));
    await fake.from("classwork").insert(lesson(5));
    await fake.from("classwork_files").insert(photo(5));
    const first = await planStep(ctx());
    expect(first.counts.lessons).toBe(1);
    expect(sets()).toHaveLength(1);
    expect(sets()[0]).toMatchObject({ kind: "lesson", status: "draft", plan_key: "lesson:L40", requested_by: null });
    expect(fake.rows("question_set_lessons")).toEqual([{ set_id: sets()[0].id, classwork_id: "L40", created_at: expect.any(String) }]);
    await planStep(ctx());
    expect(sets()).toHaveLength(1);
    // it is not his asking, so it is not counted against his day
    expect((await allowance(KID, "America/New_York")).spent).toBe(0);
  });
});

describe("asking for practice", () => {
  it("makes a set for one lesson, and gives the same set back when asked again", async () => {
    await seed(3);
    const first = await requestSet(student, ["L2"]);
    expect(first.created).toBe(true);
    expect(first.set).toMatchObject({ kind: "lesson", title: "Practice: Lesson 2 notes", status: "draft", plan_key: "lesson:L2", requested_by: KID, class_id: "c1", build: { size: 10, parts: 1, est_usd: 0.8 } });
    const again = await requestSet(student, ["L2"]);
    expect(again.created).toBe(false);
    expect(again.set.id).toBe(first.set.id);
    expect(sets()).toHaveLength(1);
  });

  it("makes one review from several lessons, whatever order they are ticked in", async () => {
    await seed(6);
    const a = await requestSet(student, ["L1", "L2", "L3", "L4", "L5"]);
    expect(a.set).toMatchObject({ kind: "mixed", title: "Review: Unit 1, Unit 2 (5 lessons)", build: { size: 20, parts: 2 } });
    const b = await requestSet(student, ["L5", "L4", "L3", "L2", "L1"]);
    expect(b.set.id).toBe(a.set.id);
    expect((await setsFor(["L1", "L2"])).length).toBe(0); // a different choice is a different set
  });

  it("refuses lessons from two classes, and a lesson with nothing to read", async () => {
    await seed(2);
    await fake.from("classes").insert({ id: "c2", name: "Science 8", active: true });
    await fake.from("classwork").insert(lesson(9, { class_id: "c2" }));
    await fake.from("classwork_files").insert(photo(9));
    await expect(requestSet(student, ["L1", "L9"])).rejects.toMatchObject({ status: 400, message: "Pick lessons from one class." });
    await fake.from("classwork").insert(lesson(10, { materials: [] }));
    await expect(requestSet(student, ["L10"])).rejects.toMatchObject({ status: 400 });
    await expect(requestSet(student, [])).rejects.toMatchObject({ status: 400 });
    expect(sets()).toHaveLength(0);
  });

  it("stops at the day's limit, counting a set still being written at its estimate", async () => {
    await seed(40);
    fake.rows<Record<string, unknown>>("settings")[0].asked_sets_daily_usd = 2;
    const big = Array.from({ length: 12 }, (_, i) => `L${i + 1}`); // about $1.80
    await requestSet(student, big);
    expect((await allowance(KID, "America/New_York")).spent).toBeCloseTo(1.8);
    await expect(requestSet(student, ["L20"])).rejects.toMatchObject({ status: 429, message: LIMIT_MESSAGE });
    // once it is finished, what it really cost is what counts
    const set = sets()[0];
    await fake.from("question_sets").update({ status: "ready" }).eq("id", set.id);
    await fake.from("llm_usage").insert({ set_id: set.id, cost_usd: 1, purpose: "author" });
    expect((await allowance(KID, "America/New_York")).left).toBeCloseTo(1);
    expect((await requestSet(student, ["L20"])).created).toBe(true);
  });

  it("counts real cost and estimate the right way round", () => {
    const usage = [{ set_id: "a", cost_usd: "0.20" }, { set_id: "b", cost_usd: 0.9 }, { set_id: "c", cost_usd: 0.4 }];
    const of = (id: string, status: QuestionSetRow["status"]) => ({ id, status, requested_at: "", build: { size: 10, parts: 1, est_usd: 0.55 } });
    expect(spentOn([of("a", "draft")], usage)).toBeCloseTo(0.55); // the bill has not all arrived
    expect(spentOn([of("b", "draft")], usage)).toBeCloseTo(0.9); // it has already cost more than expected
    expect(spentOn([of("c", "ready")], usage)).toBeCloseTo(0.4);
  });

  it("writes new questions on the same lessons only when asked to, as a second set", async () => {
    await seed(2);
    const first = await requestSet(student, ["L1"]);
    await expect(requestSet(student, ["L1"], { fresh: true })).rejects.toMatchObject({ status: 409 });
    await fake.from("question_sets").update({ status: "ready" }).eq("id", first.set.id);
    const second = await requestSet(student, ["L1"], { fresh: true });
    expect(second.created).toBe(true);
    expect(second.set.id).not.toBe(first.set.id);
    expect(second.set.plan_key).toBe("lesson:L1:v2");
    expect(sets()).toHaveLength(2); // the first one is kept
  });
});

describe("writing a set in stages", () => {
  it("writes one lesson from its files, checks it and makes it ready, across two calls", async () => {
    await seed(2);
    const { set } = await requestSet(student, ["L2"]);
    // the first call spends its time writing
    const slow = () => (authorCalls ? 250_000 : 0);
    expect(await buildSet(set.id, slow)).toBe("more");
    expect(calls("author")).toHaveLength(1);
    expect(calls("author")[0].setId).toBe(set.id);
    expect(JSON.stringify(calls("author")[0].content)).toContain("FILE board 2.jpg");
    expect(JSON.stringify(calls("author")[0].content)).toContain("Practice for this lesson");
    expect(questions(set.id)).toHaveLength(10);
    expect(sets()[0]).toMatchObject({ status: "draft", building_since: null, build: { written: true } });
    expect(calls("verify")).toHaveLength(0);
    // the second call checks, and does not write again
    expect(await buildSet(set.id)).toBe("done");
    expect(calls("author")).toHaveLength(1);
    expect(calls("verify")).toHaveLength(10);
    expect(calls("verify").every((c) => c.setId === set.id)).toBe(true);
    expect(sets()[0].status).toBe("ready");
    expect(questions(set.id).every((q) => q.verification_status === "verified")).toBe(true);
    expect(await buildSet(set.id)).toBe("done");
    expect(calls("verify")).toHaveLength(10);
  });

  it("writes a parent's set to teach, from the curriculum heading, the work that goes with the post and the grade", async () => {
    await seed(1);
    await fake.from("profiles").update({ grade_level: 7 }).eq("id", KID);
    // a worksheet the class did: no file from the teacher, only the student's own copy of it
    const own = { title: "Rivers worksheet", url: "https://docs.example/document/d/W30/edit", kind: "Google Docs" };
    await fake.from("classwork").insert(lesson(30, { title: "Rivers WS", category: "assignment", materials: [], submitted: [own] }));
    await fake.from("classwork_files").insert(photo(30, { url: own.url, title: "Rivers worksheet.pdf", content_type: "application/pdf" }));
    // and one with nothing but its heading
    await fake.from("classwork").insert(lesson(31, { title: "Deltas", category: "assignment", materials: [] }));
    await fake.from("curriculum_notes").insert([
      { classwork_id: "L30", fingerprint: "x", chapter: "Unit 4: Rivers", section: "4.1 How a river shapes land", summary: "The class answered questions on erosion and deposition.", activity: "classwork" },
      { classwork_id: "L31", fingerprint: "x", chapter: "Unit 4: Rivers", section: "4.2 Deltas", summary: "", activity: "classwork" },
    ]);
    // the student cannot ask for these; a parent can
    await expect(requestSet(student, ["L30"])).rejects.toMatchObject({ status: 400 });
    const { set } = await requestSet(student, ["L30", "L31"], { parent: "MUM" });
    expect(set).toMatchObject({ kind: "mixed", requested_by: "MUM", build: { size: 10, parts: 1, teach: true } });
    expect(await buildSet(set.id)).toBe("done");
    const sent = JSON.stringify(calls("author")[0].content);
    for (const said of ["Practice that teaches, assigned by a parent, on these 2 lessons, for a student in grade 7", "In the curriculum: Unit 4: Rivers \u203a 4.1 How a river shapes land. What the class did: The class answered questions on erosion and deposition.", "In the curriculum: Unit 4: Rivers \u203a 4.2 Deltas", "FILE Rivers worksheet.pdf LABEL", "the student's own copy of the work", "in the order they were taught"]) expect(sent).toContain(said);
    expect(sent).not.toContain("The teacher's own files for it are attached");
    expect(authorPrompt.system).toContain("## Practice that teaches");
    expect(authorPrompt.system).toContain("the headings and his grade are enough");
    // his own set from a lesson is written as before
    const plain = await requestSet(student, ["L1"]);
    expect(plain.set.build).not.toHaveProperty("teach");
    await buildSet(plain.set.id);
    expect(JSON.stringify(calls("author")[1].content)).toContain("Student level: grade 7");
    expect(calls("verify").length).toBeGreaterThan(0);
    expect(calls("verify").every((c) => JSON.stringify(c.content).includes("Student level: grade 7"))).toBe(true);
    expect(JSON.stringify(calls("author")[1].content)).toContain("Practice for this lesson. The teacher's own files");
  });

  it("writes a long teaching set from headings and outlines, reading a worksheet copy where that is all there is", async () => {
    await seed(3);
    const own = { title: "Sheet", url: "https://docs.example/document/d/W40/edit", kind: "Google Docs" };
    await fake.from("classwork").insert(lesson(40, { title: "Sheet 40", category: "assignment", materials: [], submitted: [own] }));
    await fake.from("classwork_files").insert(photo(40, { url: own.url, title: "Sheet 40.pdf", content_type: "application/pdf" }));
    await fake.from("classwork").insert(lesson(41, { title: "Topic 41", category: "assessment", materials: [] }));
    await fake.from("curriculum_notes").insert([40, 41].map((n) => ({ classwork_id: `L${n}`, fingerprint: "x", chapter: "Unit 9: Graphs", section: `9.${n} Reading graphs`, summary: "", activity: n === 41 ? "assessment" : "classwork" })));
    const { set } = await requestSet(student, ["L1", "L2", "L3", "L40", "L41"], { parent: "MUM" });
    expect(await buildSet(set.id)).toBe("done");
    // four have something to read, and the copy that is the student's own is said to be
    expect(calls("lesson-outline")).toHaveLength(4);
    expect(calls("lesson-outline").filter((c) => JSON.stringify(c.content).includes("student's own copy"))).toHaveLength(1);
    const parts = calls("author").map((c) => JSON.stringify(c.content));
    expect(parts).toHaveLength(2);
    expect(parts.every((p) => p.includes("Practice that teaches, assigned by a parent, on 5 lessons") && !p.includes("cumulative review"))).toBe(true);
    expect(parts.filter((p) => p.includes("In the curriculum: Unit 9: Graphs \u203a 9.41 Reading graphs"))).toHaveLength(1);
    expect(sets().find((s) => s.id === set.id)!.status).toBe("ready");
  });

  it("writes a long review from outlines, in parts, and puts the questions in one order", async () => {
    await seed(5);
    const { set } = await requestSet(student, ["L1", "L2", "L3", "L4", "L5"]);
    expect(await buildSet(set.id)).toBe("done");
    expect(calls("lesson-outline")).toHaveLength(5);
    expect(fake.rows("lesson_outlines")).toHaveLength(5);
    const parts = calls("author").map((c) => JSON.stringify(c.content));
    expect(parts).toHaveLength(2);
    expect(parts.every((p) => p.includes("cumulative review") && !p.includes("FILE board"))).toBe(true);
    // each lesson belongs to exactly one part
    for (let n = 1; n <= 5; n++) expect(parts.filter((p) => p.includes(`[YOURS] Lesson ${n} notes`))).toHaveLength(1);
    const qs = questions(set.id);
    expect(qs).toHaveLength(20);
    expect(qs.map((q) => q.position)).toEqual(Array.from({ length: 20 }, (_, i) => i));
    const mains = qs.filter((q) => !q.is_spare);
    expect(mains.map((q) => q.difficulty)).toEqual([...mains.map((q) => q.difficulty)].sort((a, b) => a - b));
    expect(qs.slice(16).every((q) => q.is_spare)).toBe(true);
    expect(sets()[0].status).toBe("ready");
  });

  it("does not start writing in a call that already spent its time reading the lessons", async () => {
    await seed(5);
    const { set } = await requestSet(student, ["L1", "L2", "L3", "L4", "L5"]);
    let clock = 0;
    expect(await buildSet(set.id, () => (clock += 20_000))).toBe("more");
    expect(calls("lesson-outline")).toHaveLength(5);
    expect(calls("author")).toHaveLength(0);
    expect(await buildSet(set.id)).toBe("done");
    expect(calls("lesson-outline")).toHaveLength(5); // read once
    expect(calls("author")).toHaveLength(2);
  });

  it("after one part fails, writes only that part again", async () => {
    await seed(5);
    const { set } = await requestSet(student, ["L1", "L2", "L3", "L4", "L5"]);
    let failed = false;
    failAuthor = (call) => {
      const mine = JSON.stringify(call.content).includes("you are writing part 2");
      if (mine && !failed) return (failed = true);
      return false;
    };
    expect(await buildSet(set.id)).toBe("failed");
    expect(fake.rows("question_set_parts")).toHaveLength(1);
    expect(questions(set.id)).toHaveLength(10);
    expect(sets()[0]).toMatchObject({ status: "draft", build: { attempts: 1, error: "writer fell over" } });
    // not straight away: the cause may not be the set
    expect(mayContinue(sets()[0])).toBe(false);
    expect(await buildSet(set.id)).toBe("done");
    expect(calls("author")).toHaveLength(3);
    expect(questions(set.id)).toHaveLength(20);
    expect(new Set(questions(set.id).map((q) => q.prompt)).size).toBe(20);
    expect(sets()[0].status).toBe("ready");
  });

  it("two calls at once do not both write the set", async () => {
    await seed(2);
    const { set } = await requestSet(student, ["L1"]);
    const [a, b] = await Promise.all([buildSet(set.id), buildSet(set.id)]);
    expect([a, b].sort()).toEqual(["busy", "done"]);
    expect(calls("author")).toHaveLength(1);
  });

  it("the pipeline leaves a set alone while it is being written for him, and takes it over when that call has died", async () => {
    await seed(2);
    const { set } = await requestSet(student, ["L1"]);
    await fake.from("question_sets").update({ building_since: new Date().toISOString() }).eq("id", set.id);
    await authorStep(ctx());
    expect(calls("author")).toHaveLength(0);
    await fake.from("question_sets").update({ building_since: new Date(Date.now() - CLAIM_MS - 1000).toISOString() }).eq("id", set.id);
    expect(await setsAwaiting()).toBe(1);
    const step = await authorStep(ctx());
    expect(step.counts.authored).toBe(1);
    expect(calls("author")).toHaveLength(1);
    expect(sets()[0]).toMatchObject({ building_since: null, build: { written: true } });
  });

  it("puts a set aside for a parent after three failures, and does not count a used-up budget as one", async () => {
    await seed(2);
    const { set } = await requestSet(student, ["L1"]);
    await noteFailure(set.id, new LlmError("pipeline_budget", "Set-writing budget for this month is used."));
    expect(sets()[0]).toMatchObject({ status: "draft", build: { attempts: 0 } });
    for (let i = 0; i < 3; i++) await noteFailure(set.id, new Error("writer fell over"));
    expect(sets()[0]).toMatchObject({ status: "retired", needs_parent_review: true, build: { attempts: 3 } });
    expect(sets()[0].review_note).toContain("failed 3 times");
    expect(mayContinue(sets()[0])).toBe(false);
    expect(await setsAwaiting()).toBe(0);
  });

  it("reads a lesson again for its outline only when its files have changed", async () => {
    await seed(4);
    const { set } = await requestSet(student, ["L1", "L2", "L3", "L4"]);
    expect(await ensureOutlines(set)).toEqual({ made: 4, left: 0 });
    expect(await ensureOutlines(set)).toEqual({ made: 0, left: 0 });
    await fake.from("classwork_files").update({ fetched_at: "2027-02-01T10:00:00Z" }).eq("id", "f3");
    expect(await ensureOutlines(set)).toEqual({ made: 1, left: 0 });
    expect(fake.rows("lesson_outlines")).toHaveLength(4);
  });

  it("around the daily run, restarts the sets that are waiting and no others", async () => {
    await seed(4);
    const waiting = await requestSet(student, ["L1"]);
    const busy = await requestSet(student, ["L2"]);
    await fake.from("question_sets").update({ building_since: new Date().toISOString() }).eq("id", busy.set.id);
    const done = await requestSet(student, ["L3"]);
    await fake.from("question_sets").update({ status: "ready" }).eq("id", done.set.id);
    await fake.from("question_sets").insert({ class_id: "c1", kind: "assignment", title: "Practice: homework", plan_key: "asg:1" }); // the pipeline's own
    const sent: { url: string; auth: string | null; body: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url, auth: new Headers(init.headers).get("authorization"), body: String(init.body) });
      return new Response("{}", { status: 202 });
    });
    try {
      expect(await kickAwaiting()).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toMatch(/\/api\/cron\/build-set$/);
    expect(sent[0].auth).toBe("Bearer test-secret");
    expect(JSON.parse(sent[0].body)).toEqual({ set: waiting.set.id });
  });

  it("says when a waiting page may start the next stage", () => {
    const base = { status: "draft" as const, building_since: null, build: { size: 10, parts: 1, est_usd: 0.55 } };
    expect(mayContinue(base)).toBe(true);
    expect(mayContinue({ ...base, building_since: new Date().toISOString() })).toBe(false);
    expect(mayContinue({ ...base, status: "ready" })).toBe(false);
    expect(mayContinue({ ...base, build: null })).toBe(false); // a set planned from an assignment is the pipeline's
    expect(mayContinue({ ...base, build: { ...base.build, rounds: 12 } })).toBe(false);
    expect(mayContinue({ ...base, build: { ...base.build, error: "x", tried_at: new Date(Date.now() - 11 * 60_000).toISOString(), attempts: 1 } })).toBe(true);
  });
});

describe("finding practice again", () => {
  it("keeps a finished set in the library with a way to do it again", async () => {
    await seed(3);
    const one = await requestSet(student, ["L1"]);
    const two = await requestSet(student, ["L2"]);
    await buildSet(one.set.id);
    await fake.from("sessions").insert({ id: "s1", student_id: KID, set_id: one.set.id, state: "finished", finished_at: "2027-02-10T20:00:00Z" });
    const list = await library(KID);
    expect(list.map((e) => e.state).sort()).toEqual(["ready", "writing"]);
    const map = byLesson(list);
    const done = map.get("L1")!;
    expect(done.finished).toHaveLength(1);
    expect(renderToStaticMarkup(<SetAction entry={done} />)).toContain("Practice again");
    expect(renderToStaticMarkup(<SetAction entry={done} />)).toContain(`/practice/start?set=${one.set.id}`);
    expect(renderToStaticMarkup(<SetAction entry={map.get("L2")!} />)).toContain("Being written");
    expect(renderToStaticMarkup(<SetAction entry={map.get("L2")!} />)).toContain(`/practice/sets/${two.set.id}`);
    expect(map.has("L3")).toBe(false);

    await fake.from("sessions").insert({ id: "s2", student_id: KID, set_id: one.set.id, state: "active" });
    expect(renderToStaticMarkup(<SetAction entry={byLesson(await library(KID)).get("L1")!} />)).toContain("Continue");
  });

  it("the button sends the lessons it is for", () => {
    const html = renderToStaticMarkup(<MakePractice lessons={["L1", "L2"]} back="/lessons?class=c1" label="Make practice" fresh />);
    expect(html).toContain('name="lesson" value="L1"');
    expect(html).toContain('name="lesson" value="L2"');
    expect(html).toContain('name="fresh" value="1"');
    expect(html).toContain("Make practice");
  });
});

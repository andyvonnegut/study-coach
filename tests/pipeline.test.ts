import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { authored, mustImpl, noAnswer, verifierSays } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));

const callStructured = vi.fn();
vi.mock("@/lib/llm", () => ({
  callStructured: (...a: unknown[]) => callStructured(...a),
  streamWithTool: vi.fn(),
  modelFor: (tier: string) => `mock-${tier}`,
  getLlmStatus: async () => (fake.rows<{ llm_status: null | { code: string; message: string; at: string } }>("settings")[0]?.llm_status ?? null),
  spentThisMonthUsd: async () => 0,
}));

import { addDays, localDate } from "@/lib/dates";
import { createImport } from "@/lib/ingest";
import { LlmError } from "@/lib/llm-errors";
import { runPipeline } from "@/lib/pipeline/run";

const today = localDate("America/New_York");
const due = addDays(today, 3);

/** Ten distinct, correct questions (eight main, two spare) whose answers the fake verifier can look up. */
const QUESTIONS = Array.from({ length: 10 }, (_, i) => {
  const n = i + 1;
  return authored({
    prompt: `Solve $x + ${n} \\le ${2 * n + 3}$. (item ${n})`,
    answer: { ...noAnswer, expression: `x <= ${n + 3}` },
    accepted_forms: [],
    common_wrong: [{ answer: `x >= ${n + 3}`, misconception: "flipped the sign without dividing by a negative" }],
    hints: ["What is being added to x?", "Undo the addition on both sides.", "Subtract the same number from each side and keep the symbol as it is."],
    difficulty: Math.min(5, 1 + Math.floor(i / 2)),
    is_spare: i >= 8,
  });
});

function fakeModel(call: { purpose: string; content: unknown }) {
  const sent = JSON.stringify(call.content);
  switch (call.purpose) {
    case "extract":
      return {
        class_name: "Algebra 1",
        assignments: [{ class_name: "Algebra 1", title: "Lesson 5.3 Practice", description: "Two-step inequalities, problems 1-20", due_date: due, type: "homework", status: "assigned", materials: [], source_url: null }],
        unit_info: { current_unit: "Unit 5: Inequalities", topics: ["two-step inequalities"], textbook: null, upcoming_assessments: [], teacher_style_notes: [], notes: [] },
        contained_instructions: false,
      };
    case "refine-context":
      return {
        changed: true,
        change_note: "Added Unit 5 and the Lesson 5.3 homework.",
        doc: { current_unit: "Unit 5: Inequalities", topics_covered: ["two-step inequalities"], skills: ["Solve two-step inequalities"], textbook: null, teacher_question_styles: [], upcoming_assessments: [], student_strengths: [], recurring_mistakes: [], notes: [] },
        unsure: [],
      };
    case "author":
      return { understood: true, parent_note: null, skills: [{ name: "Solve two-step inequalities", description: "", prerequisites: [] }], questions: QUESTIONS };
    case "verify": {
      const q = QUESTIONS.find((x) => sent.includes(`(item ${QUESTIONS.indexOf(x) + 1})`));
      return verifierSays({ answer: { ...noAnswer, expression: q!.answer.expression } });
    }
    default:
      throw new Error(`unexpected model call: ${call.purpose}`);
  }
}

const snapshot = () => ({
  imports: fake.rows("imports").length,
  assignments: fake.rows("assignments").length,
  contexts: fake.rows("class_context").length,
  sets: fake.rows("question_sets").length,
  questions: fake.rows("questions").length,
  secrets: fake.rows("question_secrets").length,
  skills: fake.rows("skills").length,
  reminders: fake.rows("reminders_log").length,
});

beforeEach(async () => {
  fake = new FakeDb();
  callStructured.mockReset();
  callStructured.mockImplementation(async (call) => fakeModel(call));
  vi.stubEnv("ALLOWED_EMAILS", "kid@example.com:student,parent@example.com:parent");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://study.example.com");
  await fake.from("profiles").insert({ id: "stu-1", email: "kid@example.com", role: "student", display_name: "Kid", timezone: "America/New_York", reminder_prefs: { enabled: true, days: [0, 1, 2, 3, 4, 5, 6] } });
  await fake.from("profiles").insert({ id: "par-1", email: "parent@example.com", role: "parent", display_name: "Parent", timezone: "America/New_York", reminder_prefs: {} });
});

describe("daily pipeline", () => {
  it("goes from a pasted import to a verified, ready set", async () => {
    await createImport({ source: "paste", rawText: "Algebra 1: Lesson 5.3 Practice due Friday. Two-step inequalities, problems 1-20." });
    const run = await runPipeline("manual");
    expect(run.error).toBeNull();
    expect(run.status).toBe("done");

    expect(fake.rows<{ status: string }>("imports")[0].status).toBe("processed");
    expect(fake.rows("assignments")).toHaveLength(1);
    const ctx = fake.rows<{ version: number; change_note: string }>("class_context");
    expect(ctx).toHaveLength(1);
    expect(ctx[0]).toMatchObject({ version: 1, change_note: "Added Unit 5 and the Lesson 5.3 homework." });

    const sets = fake.rows<{ status: string; needs_parent_review: boolean; plan_key: string }>("question_sets");
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ status: "ready", needs_parent_review: false });
    const questions = fake.rows<{ verification_status: string; prompt_version: string }>("questions");
    expect(questions).toHaveLength(10);
    expect(questions.every((q) => q.verification_status === "verified")).toBe(true);
    expect(questions.every((q) => Boolean(q.prompt_version))).toBe(true); // prompt version is stored on what it produced
    expect(fake.rows("question_secrets")).toHaveLength(10);
    expect(Object.keys(run.steps)).toEqual(["pull", "extract", "refine", "plan", "author", "verify", "remind"]);
    expect(fake.rows("job_runs")).toHaveLength(1);
  });

  it("is idempotent: a second run creates no assignments, sets, questions or emails, and calls no model", async () => {
    await createImport({ source: "paste", rawText: "Algebra 1: Lesson 5.3 Practice due Friday. Two-step inequalities, problems 1-20." });
    await runPipeline("manual");
    const before = snapshot();
    expect(before.reminders).toBeGreaterThan(0); // the student reminder was logged
    const modelCalls = callStructured.mock.calls.length;

    const again = await runPipeline("cron");
    expect(again.status).toBe("done");
    expect(snapshot()).toEqual(before);
    expect(callStructured.mock.calls.length).toBe(modelCalls);

    // the same content arriving again (for example from the API door) is also a no-op
    const dup = await createImport({ source: "paste", rawText: "Algebra 1: Lesson 5.3 Practice due Friday. Two-step inequalities, problems 1-20." });
    expect(dup.duplicate).toBe(true);
    await runPipeline("cron");
    expect(snapshot()).toEqual(before);
  });

  it("a re-worded import of the same assignment updates it instead of adding a second one or a second set", async () => {
    await createImport({ source: "paste", rawText: "first wording" });
    await runPipeline("manual");
    await createImport({ source: "paste", rawText: "second wording of the same thing" });
    await runPipeline("manual");
    expect(fake.rows("imports")).toHaveLength(2);
    expect(fake.rows("assignments")).toHaveLength(1);
    expect(fake.rows("question_sets")).toHaveLength(1);
  });

  it("holds back a set with too few verified questions and flags it for the parent", async () => {
    callStructured.mockImplementation(async (call) => {
      if (call.purpose === "verify") return verifierSays({ answer: { ...noAnswer, expression: "x <= 999" } }); // verifier disagrees with every key
      if (call.purpose === "repair") return { can_repair: false, question: QUESTIONS[0] };
      return fakeModel(call);
    });
    await createImport({ source: "paste", rawText: "homework" });
    const run = await runPipeline("manual");
    expect(run.status).toBe("done");
    const set = fake.rows<{ status: string; needs_parent_review: boolean; review_note: string }>("question_sets")[0];
    expect(set.status).not.toBe("ready");
    expect(set.needs_parent_review).toBe(true);
    expect(set.review_note).toMatch(/passed verification/);
    expect(fake.rows<{ verification_status: string }>("questions").every((q) => q.verification_status === "failed")).toBe(true);
    // the parent hears about it the same day
    expect(fake.rows<{ kind: string }>("reminders_log").some((r) => r.kind === "parent_alert")).toBe(true);
  });

  it("one class failing does not block the others", async () => {
    await createImport({ source: "json", className: "Science", rawJson: { class: "Science", title: "Forces lab", due } });
    await createImport({ source: "json", className: "Algebra 1", rawJson: { class: "Algebra 1", title: "Lesson 5.3 Practice", due } });
    callStructured.mockImplementation(async (call) => {
      const sent = JSON.stringify(call.content);
      if ((call.purpose === "refine-context" || call.purpose === "author") && sent.includes("Science")) throw new Error("model had a bad day");
      return fakeModel(call);
    });
    const run = await runPipeline("manual");
    expect(fake.rows("assignments")).toHaveLength(2);
    const ready = fake.rows<{ status: string; title: string }>("question_sets").filter((s) => s.status === "ready");
    expect(ready).toHaveLength(1);
    expect(JSON.stringify(run.steps)).toContain("model had a bad day");
  });

  it("treats a used-up set-writing budget as 'continue tomorrow', not as a failure", async () => {
    await createImport({ source: "paste", rawText: "homework" });
    callStructured.mockImplementation(async (call) => {
      if (call.purpose === "author") throw new LlmError("pipeline_budget", "Set-writing budget for today is used ($1.05 of $1.05).");
      return fakeModel(call);
    });
    const run = await runPipeline("cron");
    expect(run.status).toBe("done");
    expect(run.error).toMatch(/next daily run/);
    expect(fake.rows("assignments")).toHaveLength(1); // earlier steps kept their work
    expect(fake.rows<{ status: string }>("question_sets")[0].status).toBe("draft"); // written on a later run
    expect(fake.rows<{ kind: string }>("reminders_log").some((r) => r.kind === "parent_alert")).toBe(false);
  });

  it("stops cleanly when the Claude account is out of credit, says so, and still tells the parent", async () => {
    await createImport({ source: "paste", rawText: "homework" });
    callStructured.mockRejectedValue(new LlmError("out_of_credit", "Your credit balance is too low to access the Anthropic API."));
    const run = await runPipeline("cron");
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/credit|out of money|billing/i);
    expect(fake.rows<{ status: string }>("imports")[0].status).toBe("pending"); // nothing lost; picked up next time
    expect(run.steps.remind).toBeDefined();
    expect(fake.rows<{ kind: string }>("reminders_log").some((r) => r.kind === "parent_alert")).toBe(true);
  });
});

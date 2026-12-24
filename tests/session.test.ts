import { describe, expect, it } from "vitest";
import { leaksAnswer } from "@/lib/grading/leak";
import { AnswerGate } from "@/lib/session/gate";
import { initialQueue, nextQueue, type QMeta } from "@/lib/session/adaptive";
import { planSets } from "@/lib/pipeline/plan";
import { nextScore, outcomeValue, reviewDue } from "@/lib/mastery";
import type { AnswerKey } from "@/lib/grading/compare";

const expr: AnswerKey = { kind: "expression", expr: "x <= 3" };

describe("answer leak detection", () => {
  it("flags the final answer in any equivalent spelling", () => {
    expect(leaksAnswer("So the answer is $x \\le 3$.", expr, [])).toBe(true);
    expect(leaksAnswer("That gives x ≤ 3", expr, [])).toBe(true);
    expect(leaksAnswer("You end up with 3 >= x.", expr, [])).toBe(true);
  });
  it("does not flag intermediate steps or general talk", () => {
    expect(leaksAnswer("Subtract 1 from both sides to get $2x \\le 6$.", expr, [])).toBe(false);
    expect(leaksAnswer("Close! You got the direction right, but look at the dot.", expr, [])).toBe(false);
    expect(leaksAnswer("What happens to 12x <= 36 when you divide by 12?", expr, [])).toBe(false);
  });
  it("flags numeric answers stated as results, not numbers used in steps", () => {
    const key: AnswerKey = { kind: "numeric", value: 14, tolerance: null };
    expect(leaksAnswer("The answer is 14.", key, [])).toBe(true);
    expect(leaksAnswer("So n = 14", key, [])).toBe(true);
    expect(leaksAnswer("Divide 14 into both sides first.", key, [])).toBe(false);
    expect(leaksAnswer("That equals 140, keep going.", key, [])).toBe(false);
  });
  it("flags naming the correct option", () => {
    const key: AnswerKey = { kind: "choice", option_id: "B" };
    expect(leaksAnswer("The correct answer is B.", key, [])).toBe(true);
    expect(leaksAnswer("Option B is correct", key, [])).toBe(true);
    expect(leaksAnswer("Look again at how option B and option C differ.", key, [])).toBe(false);
  });
});

describe("answer gate between the tutor and the browser", () => {
  const run = (mode: "open" | "guard" | "buffer", chunks: string[], correct: boolean) => {
    const out: string[] = [];
    const gate = new AnswerGate(mode, expr, [], (t) => out.push(t));
    for (const c of chunks) gate.push(c);
    const final = gate.finish(correct);
    return { streamed: out.join(""), final };
  };
  it("withholds a sentence that states the answer while he is still wrong", () => {
    const r = run("guard", ["You subtracted correctly. ", "The answer is x <= 3. ", "What do you divide by?"], false);
    expect(r.final).toContain("You subtracted correctly.");
    expect(r.final).toContain("What do you divide by?");
    expect(r.final).not.toContain("x <= 3");
    expect(r.streamed).toBe(r.final);
  });
  it("catches an answer split across stream chunks", () => {
    const r = run("guard", ["Good start. So x ", "<= ", "3", " is what you want. Try it."], false);
    expect(r.final).not.toMatch(/x\s*<=\s*3/);
  });
  it("gives a fallback instead of an empty reply when everything was withheld", () => {
    const r = run("guard", ["x <= 3."], false);
    expect(r.final).toContain("next step");
  });
  it("lets the confirmation through once he is right", () => {
    expect(run("open", ["Yes! $x \\le 3$ is right."], true).final).toContain("x \\le 3");
    const buffered = run("buffer", ["Yes, x <= 3. ", "Nice."], true);
    expect(buffered.final).toContain("x <= 3");
  });
  it("holds a photo-answer reply until the verdict, then guards it if he was wrong", () => {
    const out: string[] = [];
    const gate = new AnswerGate("buffer", expr, [], (t) => out.push(t));
    gate.push("I can see your work. It should be x <= 3. Check line two.");
    expect(out).toEqual([]);
    const final = gate.finish(false);
    expect(final).not.toContain("x <= 3");
    expect(final).toContain("Check line two.");
  });
});

describe("adaptive flow", () => {
  const q = (id: string, skill: string, difficulty: number, position: number, is_spare = false): QMeta => ({ id, skill_id: skill, difficulty, position, is_spare });
  const all = [q("a", "s1", 1, 0), q("b", "s1", 1, 1), q("c", "s1", 2, 2), q("d", "s2", 3, 3), q("e", "s2", 4, 4), q("sp1", "s1", 2, 5, true), q("sp2", "s2", 3, 6, true)];
  it("starts with main questions in order", () => {
    expect(initialQueue(all)).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("inserts one same-skill spare after two or more hints", () => {
    const r = nextQueue(all[2], { result: "correct", hintLevel: 2, tries: 3 }, ["d", "e"], ["a", "b"], all);
    expect(r.queue).toEqual(["sp1", "d", "e"]);
    expect(r.inserted).toBe("sp1");
  });
  it("does not insert a spare twice, or after a spare", () => {
    expect(nextQueue(all[2], { result: "correct", hintLevel: 3, tries: 2 }, ["d"], ["a", "sp1"], all).inserted).toBeNull();
    expect(nextQueue(all[5], { result: "correct", hintLevel: 3, tries: 2 }, ["d", "e"], ["a", "c"], all).inserted).toBeNull();
  });
  it("moves up after a first-try correct by skipping a same-level repeat", () => {
    const r = nextQueue(all[0], { result: "correct", hintLevel: 0, tries: 1 }, ["b", "c", "d", "e"], [], all);
    expect(r.skipped).toBe("b");
    expect(r.queue).toEqual(["c", "d", "e"]);
  });
  it("just moves on in the ordinary case", () => {
    const r = nextQueue(all[2], { result: "correct", hintLevel: 1, tries: 2 }, ["d", "e"], ["a", "b"], all);
    expect(r).toEqual({ queue: ["d", "e"], inserted: null, skipped: null });
  });
});

describe("mastery", () => {
  it("rises with unaided correct answers and falls with wrong ones", () => {
    expect(nextScore(0.5, 1)).toBeGreaterThan(0.5);
    expect(nextScore(0.5, 0)).toBeLessThan(0.5);
    expect(outcomeValue("correct", 0, 1)).toBe(1);
    expect(outcomeValue("correct", 3, 4)!).toBeLessThan(0.6);
    expect(outcomeValue("unclear", 0, 1)).toBeNull();
  });
  it("brings weak skills back sooner", () => {
    expect(reviewDue(0.3, "2027-01-01T00:00:00Z", "2027-01-03")).toBe(true);
    expect(reviewDue(0.7, "2027-01-01T00:00:00Z", "2027-01-03")).toBe(false);
    expect(reviewDue(0.7, "2027-01-01T00:00:00Z", "2027-01-08")).toBe(true);
    expect(reviewDue(0.9, "2026-12-01T00:00:00Z", "2027-01-08")).toBe(false);
  });
});

describe("planning", () => {
  const base = { today: "2027-01-04", activeClassIds: ["c1"], existingKeys: new Set<string>(), skills: [] };
  const a = (id: string, due: string | null, type = "homework", status = "assigned", class_id = "c1") => ({ id, class_id, title: id, due_date: due, type, status }) as never;
  it("plans work due within 7 days and tests within 5", () => {
    const planned = planSets({ ...base, assignments: [a("hw", "2027-01-08"), a("far", "2027-01-20"), a("test-soon", "2027-01-09", "test"), a("test-later", "2027-01-11", "test"), a("past", "2027-01-02"), a("done", "2027-01-06", "homework", "submitted"), a("nodate", null), a("other", "2027-01-06", "homework", "assigned", "inactive")] });
    expect(planned.map((p) => p.plan_key)).toEqual(["asg:hw", "test:test-soon"]);
    expect(planned[1].kind).toBe("test_review");
  });
  it("plans nothing the second time", () => {
    const assignments = [a("hw", "2027-01-08")];
    const first = planSets({ ...base, assignments });
    expect(planSets({ ...base, assignments, existingKeys: new Set(first.map((p) => p.plan_key)) })).toEqual([]);
  });
  it("plans one spaced review per class per week for weak skills", () => {
    const skills = [{ id: "s", class_id: "c1", name: "Graph inequalities", score: 0.3, last_practiced_at: "2026-12-30T00:00:00Z" }];
    const planned = planSets({ ...base, assignments: [], skills });
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ kind: "spaced_review", plan_key: "review:c1:2027-W01" });
  });
});

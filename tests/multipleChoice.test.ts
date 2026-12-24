import { describe, expect, it } from "vitest";
import { checkExactlyOneCorrect } from "@/lib/grading/multipleChoice";

const ids = ["A", "B", "C", "D"];
const evals = (correct: string[]) => ids.map((id) => ({ id, correct: correct.includes(id), reason: "" }));

describe("exactly-one-correct multiple choice check", () => {
  it("passes when one option is correct and it is the keyed one", () => {
    expect(checkExactlyOneCorrect(ids, evals(["B"]), "B").ok).toBe(true);
  });
  it("fails when two options are correct (the failure seen in the manual sessions)", () => {
    const r = checkExactlyOneCorrect(ids, evals(["B", "D"]), "B");
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("more than one correct");
  });
  it("fails when no option is correct", () => {
    expect(checkExactlyOneCorrect(ids, evals([]), "B").ok).toBe(false);
  });
  it("fails when the verifier's single correct option is not the key", () => {
    const r = checkExactlyOneCorrect(ids, evals(["C"]), "B");
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("key says B");
  });
  it("fails when the verifier skipped an option", () => {
    const r = checkExactlyOneCorrect(ids, evals(["B"]).slice(0, 3), "B");
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("did not evaluate");
  });
  it("fails on a key that is not an option, or duplicate ids", () => {
    expect(checkExactlyOneCorrect(ids, evals(["B"]), "E").ok).toBe(false);
    expect(checkExactlyOneCorrect(["A", "A", "B"], evals(["B"]), "B").ok).toBe(false);
  });
});

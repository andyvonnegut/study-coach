import { describe, expect, it } from "vitest";
import { gradeDeterministic } from "@/lib/grading/compare";
import { draftFromAuthored } from "@/lib/questions/authored";
import { staticChecks } from "@/lib/questions/verify";
import { SEED_QUESTIONS, SEED_SKILLS } from "@/lib/seed/inequalities";

describe("hand-written seed set", () => {
  it("covers every skill in the unit, with at least 8 main questions and spares", () => {
    const main = SEED_QUESTIONS.filter((q) => !q.is_spare);
    expect(main.length).toBeGreaterThanOrEqual(8);
    expect(SEED_QUESTIONS.some((q) => q.is_spare)).toBe(true);
    for (const s of SEED_SKILLS) expect(main.some((q) => q.skill === s), s).toBe(true);
    expect(main.map((q) => q.difficulty)).toEqual([...main.map((q) => q.difficulty)].sort((a, b) => a - b)); // easy to hard
    expect(main.some((q) => q.type === "graph_draw")).toBe(true);
    expect(main.some((q) => q.type === "graph_select" && q.options?.[0].figure?.kind === "number_line")).toBe(true);
    expect(main.some((q) => q.options?.[0].figure?.kind === "coordinate_plane")).toBe(true);
  });

  it.each(SEED_QUESTIONS.map((q) => [q.prompt.slice(0, 50), q] as const))("passes the same code checks as generated questions: %s", (_name, q) => {
    const { draft, problems } = draftFromAuthored(q);
    expect(problems).toEqual([]);
    expect(staticChecks(draft!)).toEqual([]);
  });

  it("grades its own keys and listed wrong answers correctly", () => {
    for (const q of SEED_QUESTIONS) {
      const { draft } = draftFromAuthored(q);
      const key = draft!.secrets.answer_key;
      if (key.kind !== "expression") continue;
      for (const form of [key.expr, ...draft!.secrets.accepted_forms]) expect(gradeDeterministic(key, [], { text: form }).verdict, `${q.prompt}: ${form}`).toBe("correct");
      for (const w of q.common_wrong) expect(gradeDeterministic(key, draft!.secrets.accepted_forms, { text: w.answer }).verdict, `${q.prompt}: ${w.answer}`).toBe("incorrect");
    }
  });
});

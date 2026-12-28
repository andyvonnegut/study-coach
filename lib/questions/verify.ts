import { callStructured } from "@/lib/llm";
import { judgePrompt, verifyPrompt } from "@/lib/prompts";
import { JudgeSchema, toAnswerKey, VerifierSchema, type VerifierOutput } from "@/lib/schemas";
import { gradeDeterministic, type AnswerKey, type ResponseInput } from "@/lib/grading/compare";
import { figureMatchesRelation } from "@/lib/grading/figureAgreement";
import { leaksAnswer } from "@/lib/grading/leak";
import { checkExactlyOneCorrect } from "@/lib/grading/multipleChoice";
import { mathEquivalent } from "@/lib/grading/relations";
import type { QuestionDraft } from "./authored";

export type CheckResult = { ok: boolean; notes: string[] };

function keyAsText(key: AnswerKey): string {
  switch (key.kind) {
    case "choice": return key.option_id;
    case "numeric": return String(key.value);
    case "expression": return key.expr;
    case "text": return key.text;
    case "table": return JSON.stringify(key.cells);
    case "graph": return JSON.stringify(key.figure);
  }
}

function responseFromKey(key: AnswerKey, fullTable: string[][] | null): ResponseInput {
  switch (key.kind) {
    case "choice": return { choice_id: key.option_id };
    case "numeric": return { text: String(key.value) };
    case "expression": return { text: key.expr };
    case "text": return { text: key.text };
    case "table": return { table: fullTable ?? key.cells };
    case "graph": return { graph: key.figure };
  }
}

/**
 * Checks that need no model: the figure must agree with the answer, hints must
 * not contain the answer, and no two options may be the same answer in disguise.
 */
export function staticChecks(d: QuestionDraft): string[] {
  const notes: string[] = [];
  const { question: q, secrets: s } = d;
  const key = s.answer_key;

  s.hints.forEach((h, i) => {
    if (leaksAnswer(h, key, s.accepted_forms)) notes.push(`hint ${i + 1} states the final answer`);
  });

  if (s.figure_represents) {
    const target = key.kind === "graph" ? key.figure : q.figure;
    if (target && target.kind !== "table") {
      const r = figureMatchesRelation(target, s.figure_represents);
      if (r.ok === false) notes.push(`figure does not match "${s.figure_represents}": ${r.reason}`);
    }
    if (key.kind === "expression" && q.figure && q.figure.kind !== "table") {
      if (mathEquivalent(key.expr, s.figure_represents) === false)
        notes.push(`answer key "${key.expr}" is not what the figure shows ("${s.figure_represents}")`);
    }
  }

  if (key.kind === "choice" && q.options) {
    const keyed = q.options.find((o) => o.id === key.option_id);
    if (!keyed) notes.push("keyed option missing");
    if (q.type === "graph_select" && s.option_represents) {
      for (const o of q.options) {
        const rep = s.option_represents[o.id];
        if (o.figure && o.figure.kind !== "table" && rep) {
          const r = figureMatchesRelation(o.figure, rep);
          if (r.ok === false) notes.push(`option ${o.id}'s graph does not show "${rep}": ${r.reason}`);
        }
      }
      const keyRep = s.option_represents[key.option_id];
      if (keyRep) {
        for (const o of q.options) {
          const rep = s.option_represents[o.id];
          if (o.id !== key.option_id && rep && mathEquivalent(keyRep, rep) === true)
            notes.push(`options ${key.option_id} and ${o.id} show the same solution set: two correct answers`);
        }
      }
    }
    if (keyed && q.type === "multiple_choice") {
      for (const o of q.options) {
        if (o.id === keyed.id || !o.text.trim() || !keyed.text.trim()) continue;
        const stripped = (t: string) => t.replace(/\$/g, "");
        if (/[0-9a-z]/i.test(stripped(o.text)) && mathEquivalent(stripped(keyed.text), stripped(o.text)) === true)
          notes.push(`options ${keyed.id} and ${o.id} are equivalent: two correct answers`);
      }
    }
  }
  return notes;
}

/** Compare the verifier's independent answer with the key. */
export async function compareWithVerifier(d: QuestionDraft, v: VerifierOutput, setId: string | null = null): Promise<string[]> {
  const notes: string[] = [];
  const { question: q, secrets: s } = d;
  if (!v.answerable) notes.push(`not answerable as written: ${v.issues.join("; ") || "no reason given"}`);
  if (v.hints_reveal_answer) notes.push("a hint reveals the final answer");

  if (s.answer_key.kind === "choice") {
    const r = checkExactlyOneCorrect((q.options ?? []).map((o) => o.id), v.option_evaluations, s.answer_key.option_id);
    if (!r.ok) {
      const reasons = v.option_evaluations.filter((e) => e.correct).map((e) => `${e.id}: ${e.reason}`).join(" | ");
      notes.push(`multiple choice check failed: ${r.reason}${reasons ? ` (${reasons})` : ""}`);
    }
    return notes;
  }

  const theirs = toAnswerKey(q.type, v.answer, q.draw_base);
  if (!theirs) {
    notes.push("the checker could not produce an answer of the expected type");
    return notes;
  }
  const grade = gradeDeterministic(s.answer_key, s.accepted_forms, responseFromKey(theirs, v.answer.table));
  if (grade.verdict === "correct") return notes;
  if (grade.verdict === "needs_model") {
    const judged = await callStructured({
      setId,
      purpose: "judge",
      tier: "light",
      promptVersion: judgePrompt.version,
      system: [{ type: "text", text: judgePrompt.system }],
      content: judgePrompt.build({ prompt: q.prompt, a: keyAsText(s.answer_key), b: keyAsText(theirs) }),
      schema: JudgeSchema,
      effort: "low",
      maxTokens: 2000,
      timeoutMs: 60_000,
    });
    if (!judged.equivalent) notes.push(`independent answer "${keyAsText(theirs)}" differs from the key: ${judged.reason}`);
    return notes;
  }
  notes.push(`independent answer ${keyAsText(theirs)} does not match the key (${grade.detail})`);
  return notes;
}

/** Full verification of one question. The verifier model never sees the key or the solution. */
export async function checkQuestion(d: QuestionDraft, setId: string | null = null, gradeLevel: number | null = null): Promise<CheckResult> {
  const early = staticChecks(d);
  if (early.length) return { ok: false, notes: early };
  const { question: q, secrets: s } = d;
  const view = { type: q.type, prompt: q.prompt, options: q.options, figure: q.figure, draw_base: q.draw_base };
  const v = await callStructured({
    setId,
    purpose: "verify",
    tier: "author",
    promptVersion: verifyPrompt.version,
    system: [{ type: "text", text: verifyPrompt.system, cache_control: { type: "ephemeral" } }],
    content: verifyPrompt.build({ gradeLevel, question: view, hints: s.hints }),
    schema: VerifierSchema,
    effort: "high",
    maxTokens: 12000,
    timeoutMs: 180_000,
  });
  const notes = await compareWithVerifier(d, v, setId);
  if (notes.length && v.notes) notes.push(`checker notes: ${v.notes}`);
  return { ok: notes.length === 0, notes };
}

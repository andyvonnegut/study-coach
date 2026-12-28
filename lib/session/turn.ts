import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { HttpError } from "@/lib/auth";
import { gradeDeterministic, ResponseInput, type Grade } from "@/lib/grading/compare";
import { leaksAnswer } from "@/lib/grading/leak";
import { callStructured, modelFor, streamWithTool } from "@/lib/llm";
import { classifyLlmError, friendlyLlmMessage, type LlmErrorCode } from "@/lib/llm-errors";
import { outcomeValue, recordMastery } from "@/lib/mastery";
import { PRACTICE_TEXT_MAX } from "@/lib/practice/writing";
import { latestContext } from "@/lib/pipeline/steps/refine";
import { summaryPrompt, tutorPrompt, VERDICT_TOOL } from "@/lib/prompts";
import { SummarySchema, VerdictSchema, type TutorVerdict } from "@/lib/schemas";
import { BUCKET, db, must } from "@/lib/supabase/admin";
import { toStudentQuestion } from "@/lib/student/project";
import type { ClassRow, Profile, QuestionProgress, QuestionRow, QuestionSecretsRow, QuestionSetRow, SessionRow, SessionSummary, SkillRow, Verdict } from "@/lib/types";
import { nextQueue, type Outcome, type QMeta } from "./adaptive";
import { AnswerGate } from "./gate";
import { ensureWork, ownSession, sessionView, type SessionView } from "./service";

export const TurnInput = z.object({
  session_id: z.string().uuid(),
  kind: z.enum(["answer", "chat"]),
  response: ResponseInput.optional(),
  photo_path: z.string().max(300).optional(),
  text: z.string().max(4000).optional(),
  /** Scratch-pad text at the moment of an answer. Stored with the attempt; never sent to the model. */
  scratch: z.string().max(PRACTICE_TEXT_MAX).optional(),
});
export type TurnInput = z.infer<typeof TurnInput>;

/** Events streamed to the browser. Nothing here may carry key material. */
export type TurnEvent =
  | { t: "text"; v: string }
  | { t: "done"; verdict: Verdict | "none"; advanced: boolean; view: SessionView }
  | { t: "error"; code: LlmErrorCode | "bad_request"; message: string };

const blank = (): QuestionProgress => ({ tries: 0, hint_level: 0, outcome: null, first_try_correct: false });

/** Keep student text from imitating the app's own tags. */
const safe = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›");

function describeResponse(q: QuestionRow, r: ResponseInput | undefined, hasPhoto: boolean): string {
  const parts: string[] = [];
  if (r?.choice_id) {
    const opt = q.options?.find((o) => o.id === r.choice_id);
    parts.push(`Chose option ${r.choice_id}${opt?.text ? `: ${opt.text}` : ""}`);
  }
  if (r?.text?.trim()) parts.push(r.text.trim());
  if (r?.graph) parts.push(`Drew this graph: ${JSON.stringify(r.graph)}`);
  if (r?.table) parts.push(`Filled the table: ${JSON.stringify(r.table)}`);
  if (hasPhoto) parts.push("(sent a photo of his work)");
  return parts.join("\n") || "(empty answer)";
}

/** What the student sees echoed in the chat for a structured answer. */
function displayResponse(q: QuestionRow, r: ResponseInput | undefined, hasPhoto: boolean, text?: string): string {
  if (text?.trim()) return text.trim();
  if (r?.choice_id) return `My answer: ${r.choice_id}`;
  if (r?.text?.trim()) return r.text.trim();
  if (r?.graph) return "My answer: (graph)";
  if (r?.table) return "My answer: (table)";
  return hasPhoto ? "Here's my work." : "";
}

async function photoBlock(studentId: string, path: string): Promise<Anthropic.ImageBlockParam> {
  if (!path.startsWith(`student/${studentId}/`) || path.includes("..")) throw new HttpError(400, "Bad photo path.");
  const { data, error } = await db().storage.from(BUCKET).download(path);
  if (error || !data) throw new HttpError(400, "Could not read that photo. Try uploading it again.");
  const ext = path.split(".").pop()?.toLowerCase();
  const media = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return { type: "image", source: { type: "base64", media_type: media, data: Buffer.from(await data.arrayBuffer()).toString("base64") } };
}

function contextSlice(doc: Record<string, unknown> | null): string {
  if (!doc) return "";
  const pick = (k: string) => (Array.isArray(doc[k]) ? (doc[k] as string[]).slice(0, 5).join("; ") : (doc[k] as string | null) ?? "");
  return [`Current unit: ${pick("current_unit") || "unknown"}`, `Known recurring mistakes: ${pick("recurring_mistakes") || "none recorded"}`, `Strengths: ${pick("student_strengths") || "none recorded"}`].join("\n");
}

const CANNED: Record<string, string> = {
  correct: "That's right. Nice work!",
  partial: "Part of that is right, but not all of it yet. Check each piece and try again.",
  incorrect: "Not quite. Take another look and try again.",
};

/**
 * One student turn: grade (in code where possible), let the tutor respond,
 * record the attempt, update mastery and move the session forward.
 */
export async function handleTurn(profile: Profile, input: TurnInput, emit: (e: TurnEvent) => void): Promise<void> {
  const session = await ownSession(profile.id, input.session_id);
  if (session.state !== "active" || !session.current_question_id) throw new HttpError(409, "This session is already finished.");
  const q = must(await db().from("questions").select("*").eq("id", session.current_question_id).single(), "question") as QuestionRow;
  const secrets = must(await db().from("question_secrets").select("*").eq("question_id", q.id).single(), "secrets") as QuestionSecretsRow;
  const progress: QuestionProgress = { ...blank(), ...(session.progress[q.id] ?? {}) };
  await ensureWork(session, q.id, profile.id);

  const hasPhoto = Boolean(input.photo_path);
  const isAnswer = input.kind === "answer";
  if (!isAnswer && !input.text?.trim()) throw new HttpError(400, "Type a message first.");
  if (isAnswer && !hasPhoto && !input.response) throw new HttpError(400, "Add an answer first.");

  const shown = displayResponse(q, input.response, hasPhoto, isAnswer ? undefined : input.text);
  const studentSaid = isAnswer ? describeResponse(q, input.response, hasPhoto) : input.text!.trim();
  // The chat shows "My answer: (table)". What he entered is kept beside it, so the tutor can still read it on a later turn.
  must(
    await db().from("messages").insert({ session_id: session.id, question_id: q.id, student_id: profile.id, role: "student", content: shown, photo_path: input.photo_path ?? null, meta: isAnswer ? { said: studentSaid } : null }).select("id").single(),
    "save message",
  );

  // 1. exact grading in code where the answer is structured
  let grade: Grade | null = null;
  if (isAnswer && input.response && !hasPhoto) grade = gradeDeterministic(secrets.answer_key, secrets.accepted_forms, input.response);
  const codeVerdict: Verdict | null = grade && grade.verdict !== "needs_model" ? grade.verdict : null;
  // A table with a wording the check does not know: the tutor judges those cells and is told what the check did settle.
  const partCheck = grade && !codeVerdict && secrets.answer_key.kind === "table" && input.response?.table ? grade.detail : null;

  // 2. the tutor's reply
  const alreadySaidIt = leaksAnswer(studentSaid, secrets.answer_key, secrets.accepted_forms);
  const gate = new AnswerGate(
    codeVerdict === "correct" || alreadySaidIt ? "open" : isAnswer && !codeVerdict ? "buffer" : "guard",
    secrets.answer_key,
    secrets.accepted_forms,
    (v) => emit({ t: "text", v }),
  );

  let tool: TutorVerdict | null = null;
  let replyText = "";
  let llmFailure: LlmErrorCode | null = null;
  try {
    const set = must(await db().from("question_sets").select("*").eq("id", session.set_id).single(), "set") as QuestionSetRow;
    const cls = must(await db().from("classes").select("*").eq("id", set.class_id).single(), "class") as ClassRow;
    const context = await latestContext(cls.id);
    const history = (must(
      await db().from("messages").select("role, content, photo_path, channel, meta").eq("session_id", session.id).eq("question_id", q.id).order("created_at"),
      "history",
    ) as { role: "student" | "tutor"; content: string; photo_path: string | null; channel?: string | null; meta?: { said?: string } | null }[]).filter((m) => m.channel !== "teach");
    const prior: Anthropic.MessageParam[] = history.slice(0, -1).map((m) =>
      m.role === "tutor"
        ? { role: "assistant", content: m.content }
        : { role: "user", content: `<student_work>\n${safe(m.meta?.said ?? m.content)}${m.photo_path ? "\n(photo sent earlier)" : ""}\n</student_work>` },
    );
    const content: Anthropic.ContentBlockParam[] = [];
    if (input.photo_path) content.push(await photoBlock(profile.id, input.photo_path));
    content.push({
      type: "text",
      text: [
        `<student_work kind="${isAnswer ? "answer" : "message"}">\n${safe(studentSaid)}\n</student_work>`,
        codeVerdict ? `<grader>Exact check of this answer: ${codeVerdict}. ${grade!.detail}.</grader>` : "",
        partCheck ? `<grader>Exact check of this table, not settled: ${partCheck}.</grader>` : "",
        `<turn_info>Answer attempts on this question so far, including this one: ${progress.tries + (isAnswer ? 1 : 0)}. Highest hint rung given so far: ${progress.hint_level}.</turn_info>`,
      ]
        .filter(Boolean)
        .join("\n"),
    });
    const result = await streamWithTool({
      purpose: "tutor",
      tier: "tutor",
      promptVersion: tutorPrompt.version,
      system: [
        { type: "text", text: tutorPrompt.rules, cache_control: { type: "ephemeral" } },
        {
          type: "text",
          text: tutorPrompt.questionPack({
            gradeLevel: profile.grade_level ?? null,
            className: cls.name,
            contextSlice: contextSlice((context?.doc as unknown as Record<string, unknown>) ?? null),
            question: toStudentQuestion(q),
            answerKey: secrets.answer_key,
            acceptedForms: secrets.accepted_forms,
            solution: secrets.solution,
            hints: secrets.hints,
            commonWrong: secrets.common_wrong,
          }),
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [...prior, { role: "user", content }],
      tool: VERDICT_TOOL,
      onText: (d) => gate.push(d),
      effort: "medium",
    });
    const parsed = VerdictSchema.safeParse(result.toolInput);
    tool = parsed.success ? parsed.data : null;
    if (!tool && isAnswer && !codeVerdict) tool = await fallbackVerdict(q, secrets, studentSaid, result.text);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    llmFailure = classifyLlmError(e).code;
  }

  const verdict: Verdict | "none" = !isAnswer ? "none" : codeVerdict ?? (tool && tool.verdict !== "none" ? tool.verdict : "unclear");
  if (llmFailure) {
    if (codeVerdict) {
      // The exact grade does not need the model: keep him moving.
      replyText = `${CANNED[codeVerdict]} (${friendlyLlmMessage(llmFailure, "student")})`;
      emit({ t: "text", v: replyText });
    } else {
      emit({ t: "error", code: llmFailure, message: friendlyLlmMessage(llmFailure, "student") });
      return;
    }
  } else {
    replyText = gate.finish(verdict === "correct");
    if (!replyText.trim()) {
      replyText = isAnswer && verdict !== "unclear" ? CANNED[verdict] ?? "" : "I couldn't read that clearly. Can you try again?";
      emit({ t: "text", v: replyText });
    }
  }

  // 3. record
  must(
    await db().from("messages").insert({ session_id: session.id, question_id: q.id, student_id: profile.id, role: "tutor", content: replyText.trim(), prompt_version: tutorPrompt.version, meta: { model: modelFor("tutor"), verdict, code_graded: Boolean(codeVerdict) } }).select("id").single(),
    "save reply",
  );
  progress.hint_level = Math.max(progress.hint_level, Math.min(3, Math.round(tool?.hint_level ?? 0)));

  if (tool?.flag_question) {
    await db().from("questions").update({ flagged: true, flag_note: (tool.flag_reason ?? "Flagged by the tutor during a session.").slice(0, 500) }).eq("id", q.id);
    progress.outcome = "flagged";
    const view = await advance(session, q, progress, { result: "flagged", hintLevel: progress.hint_level, tries: progress.tries }, profile);
    emit({ t: "done", verdict: "none", advanced: true, view });
    return;
  }

  if (isAnswer && verdict !== "none") {
    if (verdict !== "unclear") progress.tries += 1;
    must(
      await db()
        .from("attempts")
        .insert({
          session_id: session.id,
          question_id: q.id,
          student_id: profile.id,
          response_text: shown,
          response_json: input.response ?? null,
          photo_path: input.photo_path ?? null,
          scratch: input.scratch?.trim() || null,
          verdict,
          misconception: verdict === "correct" ? null : tool?.misconception ?? null,
          hints_used: progress.hint_level,
        })
        .select("id")
        .single(),
      "save attempt",
    );
    const value = outcomeValue(verdict, progress.hint_level, progress.tries);
    if (value !== null && q.skill_id) await recordMastery(profile.id, q.skill_id, value);
  }

  if (verdict === "correct") {
    progress.outcome = "correct";
    progress.first_try_correct = progress.tries === 1 && progress.hint_level === 0;
    const view = await advance(session, q, progress, { result: "correct", hintLevel: progress.hint_level, tries: progress.tries }, profile);
    emit({ t: "done", verdict, advanced: true, view });
    return;
  }

  const updated = { ...session.progress, [q.id]: progress };
  await db().from("sessions").update({ progress: updated }).eq("id", session.id);
  emit({ t: "done", verdict, advanced: false, view: await sessionView({ ...session, progress: updated }) });
}

async function fallbackVerdict(q: QuestionRow, secrets: QuestionSecretsRow, studentSaid: string, reply: string): Promise<TutorVerdict | null> {
  try {
    return await callStructured({
      purpose: "verdict-fallback",
      tier: "light",
      promptVersion: tutorPrompt.version,
      system: [{ type: "text", text: "A tutor replied to a student's answer but did not record a grade. From the question, the answer key, the student's answer and the tutor's reply, record the verdict the tutor reached. Use \"unclear\" if the work cannot be interpreted. A confirmation with an optional writing tip is correct. A request to fill a specific gap in partly correct work is partial." }],
      content: `Question: ${q.prompt}\nAnswer key: ${JSON.stringify(secrets.answer_key)}\n<student_work>\n${safe(studentSaid)}\n</student_work>\nTutor reply: ${reply}`,
      schema: VerdictSchema,
      effort: "low",
      maxTokens: 1500,
      timeoutMs: 30_000,
    });
  } catch {
    return null;
  }
}

/** Mark the current question finished and move to the next, or finish the session. */
async function advance(session: SessionRow, q: QuestionRow, progress: QuestionProgress, outcome: Outcome, profile: Profile): Promise<SessionView> {
  const all = must(await db().from("questions").select("id, skill_id, difficulty, is_spare, position, verification_status, flagged").eq("set_id", session.set_id), "set questions") as (QMeta & { verification_status: string; flagged: boolean })[];
  const usable = all.filter((x) => x.verification_status === "verified" && (!x.flagged || x.id === q.id));
  const done = [...session.done, q.id];
  const remaining = session.queue.filter((id) => usable.some((u) => u.id === id && !u.flagged));
  const { queue } = nextQueue(q, outcome, remaining, done, usable.filter((u) => !u.flagged || u.id === q.id));
  const nextId = queue[0] ?? null;
  const patch: Partial<SessionRow> = {
    progress: { ...session.progress, [q.id]: progress },
    done,
    queue: queue.slice(1),
    current_question_id: nextId,
  };
  if (!nextId) {
    patch.state = "finished";
    patch.finished_at = new Date().toISOString();
    patch.summary = await buildSummary({ ...session, ...patch } as SessionRow, profile);
  }
  await db().from("sessions").update(patch).eq("id", session.id);
  return sessionView({ ...session, ...patch } as SessionRow);
}

export async function buildSummary(session: SessionRow, profile: Profile): Promise<SessionSummary> {
  const set = must(await db().from("question_sets").select("*").eq("id", session.set_id).single(), "set") as QuestionSetRow;
  const questions = session.done.length ? (must(await db().from("questions").select("id, skill_id, difficulty").in("id", session.done), "questions") as Pick<QuestionRow, "id" | "skill_id" | "difficulty">[]) : [];
  const skills = must(await db().from("skills").select("*").eq("class_id", set.class_id), "skills") as SkillRow[];
  const lines = session.done.map((id, i) => {
    const q = questions.find((x) => x.id === id);
    const p = session.progress[id] ?? blank();
    const skill = skills.find((s) => s.id === q?.skill_id)?.name ?? "general";
    const how =
      p.outcome === "skipped" ? "skipped" : p.outcome === "flagged" ? "question was flagged as faulty" : p.first_try_correct ? "correct on the first try" : `correct after ${p.tries} tries, hint level ${p.hint_level}`;
    return `Q${i + 1} (${skill}, difficulty ${q?.difficulty ?? "?"}): ${how}`;
  });
  const correct = session.done.filter((id) => session.progress[id]?.outcome === "correct").length;
  const fallback: SessionSummary = {
    nailed: [],
    review: [],
    next: "",
    text: `You finished ${set.title}: ${correct} of ${session.done.length} questions solved. Nice work sticking with it.`,
  };
  try {
    void profile;
    return await callStructured({
      purpose: "summary",
      tier: "tutor",
      promptVersion: summaryPrompt.version,
      system: [{ type: "text", text: summaryPrompt.system }],
      content: summaryPrompt.build({ setTitle: set.title, lines, upcoming: set.target_date ? `this is due ${set.target_date}` : "" }),
      schema: SummarySchema,
      effort: "low",
      maxTokens: 2000,
      timeoutMs: 45_000,
    });
  } catch {
    return fallback; // never block finishing on the summary
  }
}

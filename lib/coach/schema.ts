import { z } from "zod";

/** What the reader of a piece of the student's work sends back. Lengths are asked for in the prompt and enforced in tidy(). */
export const WorkReviewSchema = z.object({
  state: z.enum(["blank", "partial", "complete"]).describe("blank: no work of the student's own yet. partial: some parts not attempted. complete: every part attempted."),
  level: z.enum(["at_level", "close", "not_yet"]).nullable().describe("Against the student's grade. null when state is blank."),
  summary: z.string().describe("One sentence, at most 30 words, on where the work stands"),
  strengths: z.array(z.string()).describe("Up to two specific things done well; empty if nothing stands out"),
  improve: z
    .array(
      z.object({
        where: z.string().describe("Which question, part, paragraph or sentence, by number or position"),
        what: z.string().describe("What to improve. Never the answer, never wording to use."),
        why: z.string().describe("What work at this grade includes that this does not yet"),
      }),
    )
    .describe("Up to four, most important first"),
  unanswered: z.array(z.string()).describe("Labels of questions or parts with no answer, for example 'Question 4'"),
});
export type WorkReview = z.infer<typeof WorkReviewSchema>;

export type Feedback = Pick<WorkReview, "summary" | "strengths" | "improve" | "unanswered">;
export type FeedbackLevel = NonNullable<WorkReview["level"]>;
export type FeedbackState = WorkReview["state"];

export type WorkFeedbackRow = {
  id: string;
  classwork_id: string;
  source: "file" | "sheet";
  /** Set for answers typed in the app. */
  sheet_id?: string | null;
  /** Set when one answer was checked; null for the whole piece of work. */
  question_id?: string | null;
  version: string | null;
  state: FeedbackState;
  level: FeedbackLevel | null;
  grade_level: number | null;
  feedback: Feedback;
  files: { id: string; title: string }[];
  model: string | null;
  prompt_version: string | null;
  created_at: string;
};

export const LEVEL_LABEL: Record<FeedbackLevel, string> = { at_level: "At grade level", close: "Close to grade level", not_yet: "Not at grade level yet" };

/** What reading a worksheet for its questions gives back. */
export const QuestionKind = z.enum(["short_answer", "paragraph", "multiple_choice", "fill_in", "other"]);
export const SheetSchema = z.object({
  suitable: z.boolean().describe("False when the work cannot be done by typing answers: drawing, a table or diagram to fill, maths to work by hand, slides to build, or no questions at all"),
  reason: z.string().describe("When not suitable, one short sentence saying why. Otherwise empty."),
  title: z.string(),
  instructions: z.string().describe("The directions on the worksheet, as written. Empty if none."),
  passage: z.string().describe("Any text printed on the worksheet that the questions are about, as written. Empty if none, or if it is longer than about 1,200 words."),
  questions: z.array(
    z.object({
      label: z.string().describe("The number or letter on the worksheet, such as '3' or '2b'. Empty if none."),
      prompt: z.string().describe("The question as written on the worksheet"),
      kind: QuestionKind,
      options: z.array(z.string()).describe("The choices, for multiple_choice. Otherwise empty."),
      in_doc_only: z.boolean().describe("True when it cannot be answered by typing: a drawing, a table to fill, a diagram to label"),
      existing_answer: z.string().describe("What the student has already typed for this question, exactly. Empty if nothing."),
    }),
  ),
});
export type Sheet = z.infer<typeof SheetSchema>;

export type HomeworkSheetRow = { id: string; classwork_id: string; file_id: string | null; doc_url: string; status: "ready" | "unsuitable"; title: string; instructions: string; passage: string; reason: string | null; model: string | null; prompt_version: string | null; created_at: string };
export type HomeworkQuestionRow = { id: string; sheet_id: string; position: number; label: string; prompt: string; kind: z.infer<typeof QuestionKind>; options: string[]; in_doc_only: boolean; created_at: string };
export type HomeworkAnswerRow = { question_id: string; student_id: string; text: string; checks: number; updated_at: string };

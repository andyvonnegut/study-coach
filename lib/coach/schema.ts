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

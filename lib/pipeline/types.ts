import type { LlmError } from "@/lib/llm-errors";

export type StepResult = {
  counts: Record<string, number>;
  errors: string[];
  /** true when the step stopped early (time budget or a blocking error) and has work left */
  more: boolean;
};

export type StepContext = {
  /** today's date in the student's timezone, YYYY-MM-DD */
  today: string;
  timezone: string;
  studentId: string | null;
  /** The student's school grade, when a parent has set it. */
  gradeLevel: number | null;
  outOfTime(): boolean;
  /** Set when the Claude API is unusable (out of credit, spend cap, bad key). */
  blocked: LlmError | null;
  /** Records a blocking Claude error and returns true; returns false for ordinary errors. */
  blockIfFatal(e: unknown): boolean;
};

export type StepName = "pull" | "extract" | "sheets" | "evaluate" | "refine" | "normalize" | "plan" | "author" | "verify" | "curriculum" | "remind";

import Anthropic from "@anthropic-ai/sdk";

export type LlmErrorCode =
  | "out_of_credit" // the Claude account has no money left or hit its monthly limit
  | "monthly_cap" // our own MONTHLY_SPEND_CAP_USD guard
  | "pipeline_budget" // the share of the monthly cap released to set-writing so far is spent; tutoring continues
  | "auth" // missing or rejected API key
  | "rate_limited"
  | "overloaded"
  | "timeout"
  | "refusal"
  | "bad_output" // model output did not match the schema
  | "bad_request"
  | "unknown";

export class LlmError extends Error {
  constructor(public code: LlmErrorCode, message: string, public retryable = false) {
    super(message);
    this.name = "LlmError";
  }
}

/** Problems that stop all model work until a person does something. */
export const BLOCKING: LlmErrorCode[] = ["out_of_credit", "monthly_cap", "auth"];
/** Problems that end the pipeline's model work for this run. */
export const PIPELINE_STOP: LlmErrorCode[] = [...BLOCKING, "pipeline_budget"];

export function classifyLlmError(e: unknown): LlmError {
  if (e instanceof LlmError) return e;
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof Anthropic.APIError) {
    const details = (e as unknown as { errorCode?: string; type?: string });
    const lower = text.toLowerCase();
    if (
      e.status === 402 ||
      details.type === "billing_error" ||
      details.errorCode === "enforced_spend_limit_reached" ||
      lower.includes("credit balance") ||
      lower.includes("spend limit") ||
      lower.includes("usage limit")
    ) {
      return new LlmError("out_of_credit", text);
    }
    if (e.status === 401 || e.status === 403) return new LlmError("auth", text);
    if (e.status === 429) return new LlmError("rate_limited", text, true);
    if (e.status === 529 || (typeof e.status === "number" && e.status >= 500)) return new LlmError("overloaded", text, true);
    if (e instanceof Anthropic.APIConnectionTimeoutError) return new LlmError("timeout", text, true);
    if (e instanceof Anthropic.APIConnectionError) return new LlmError("overloaded", text, true);
    if (e.status === 400) return new LlmError("bad_request", text);
  }
  if (/Missing environment variable ANTHROPIC_API_KEY/.test(text)) return new LlmError("auth", text);
  return new LlmError("unknown", text);
}

/** Plain-language message for the person looking at the screen. */
export function friendlyLlmMessage(code: LlmErrorCode, audience: "student" | "parent"): string {
  if (audience === "student") {
    switch (code) {
      case "out_of_credit":
        return "The tutor is out of money for now, so it can't answer. Please tell your parent. Your work so far is saved.";
      case "monthly_cap":
        return "The tutor has used up this month's budget, so it can't answer right now. Please tell your parent. Your work so far is saved.";
      case "auth":
        return "The tutor isn't set up correctly right now. Please tell your parent.";
      case "rate_limited":
      case "overloaded":
      case "timeout":
        return "The tutor is busy right now. Wait a few seconds and try again.";
      default:
        return "Something went wrong reaching the tutor. Try again in a moment.";
    }
  }
  switch (code) {
    case "out_of_credit":
      return "The Claude API account is out of credit or has reached its monthly spend limit. Tutoring and the daily pipeline are paused until credit is added or the limit resets (Claude Console → Billing).";
    case "monthly_cap":
      return "This month's spend cap (MONTHLY_SPEND_CAP_USD) has been reached. Tutoring and set-writing resume on the 1st, or raise the cap in the environment settings.";
    case "pipeline_budget":
      return "The budget for writing practice sets is used up for now (it is released a little each day), so the rest will be written on the next daily run. Tutoring still works.";
    case "auth":
      return "The Claude API key is missing or was rejected. Check ANTHROPIC_API_KEY in the environment settings.";
    case "rate_limited":
      return "Claude API rate limit reached. The next run will pick up where this one stopped.";
    case "overloaded":
    case "timeout":
      return "The Claude API was busy or timed out. The next run will retry.";
    case "refusal":
      return "The model declined this request.";
    case "bad_output":
      return "The model's reply did not match the expected format after retries.";
    default:
      return "Unexpected error calling the Claude API.";
  }
}

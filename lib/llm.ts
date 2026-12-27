import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { env } from "@/lib/env";
import { db } from "@/lib/supabase/admin";
import { BLOCKING, classifyLlmError, friendlyLlmMessage, LlmError } from "@/lib/llm-errors";

/**
 * The only place the app talks to Claude. It adds: a hard daily spend cap,
 * timeouts, retries with backoff, schema validation of everything that gets
 * stored, token/cost logging, and clear error codes (including "out of credit").
 */

export type Tier = "author" | "tutor" | "light";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

type Price = { input: number; output: number; cacheRead: number };
const PRICES: Record<string, Price> = {
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
const FALLBACK_PRICE: Price = { input: 5, output: 25, cacheRead: 0.5 }; // unknown model: assume expensive

export function modelFor(tier: Tier): string {
  return tier === "author" ? env.modelAuthor() : tier === "tutor" ? env.modelTutor() : env.modelLight();
}

export function costUsd(model: string, usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): number {
  const p = PRICES[model] ?? FALLBACK_PRICE;
  const read = usage.cache_read_input_tokens ?? 0;
  const write = usage.cache_creation_input_tokens ?? 0;
  return (
    (usage.input_tokens * p.input + usage.output_tokens * p.output + read * p.cacheRead + write * p.input * 1.25) /
    1_000_000
  );
}

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: env.anthropicKey(), maxRetries: 2 });
  return client;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Calls made while the student or parent is waiting. Everything else is set-writing. */
const INTERACTIVE = new Set(["tutor", "teach", "verdict-fallback", "summary", "extract", "class-match", "changes", "work-review", "sheet-extract", "homework-check", "practice-pick"]);

/** Estimated spend since the 1st of this month (UTC), from logged token usage. */
export async function monthUsage(): Promise<{ total: number; setWriting: number }> {
  const first = `${today().slice(0, 7)}-01`;
  const { data, error } = await db().from("llm_usage").select("cost_usd, purpose").gte("day", first);
  if (error) throw new Error(`llm_usage: ${error.message}`);
  let total = 0;
  let setWriting = 0;
  for (const r of (data ?? []) as { cost_usd: number | string; purpose: string }[]) {
    const cost = Number(r.cost_usd);
    total += cost;
    if (!INTERACTIVE.has(r.purpose)) setWriting += cost;
  }
  return { total, setWriting };
}

export async function spentThisMonthUsd(): Promise<number> {
  return (await monthUsage()).total;
}

/** How much of the month's cap set-writing may use. Checked against the month's total only: no daily or weekly pacing. */
export function setWritingAllowance(cap: number, share: number): number {
  return cap * share;
}

/**
 * Hard monthly stop. Set-writing (refine, author, verify, repair) may only use
 * part of the cap, so authoring can never leave the tutor without money.
 */
async function assertBudget(purpose: string) {
  const cap = env.monthlySpendCapUsd();
  const { total, setWriting } = await monthUsage();
  if (total >= cap) {
    throw new LlmError("monthly_cap", `Monthly spend cap reached ($${total.toFixed(2)} of $${cap.toFixed(2)}).`);
  }
  const allowance = setWritingAllowance(cap, env.pipelineBudgetShare());
  if (!INTERACTIVE.has(purpose) && setWriting >= allowance) {
    throw new LlmError("pipeline_budget", `Set-writing budget for this month is used ($${setWriting.toFixed(2)} of $${allowance.toFixed(2)}).`);
  }
}

async function logUsage(purpose: string, model: string, promptVersion: string, usage: Anthropic.Usage, setId?: string | null) {
  await db().from("llm_usage").insert({
    ...(setId ? { set_id: setId } : {}),
    day: today(),
    purpose,
    model,
    prompt_version: promptVersion,
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
    cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
    cost_usd: costUsd(model, usage),
  });
}

/** Remember blocking problems so both screens can show a banner; clear on success. */
async function setStatus(err: LlmError | null) {
  try {
    if (err === null) {
      await db().from("settings").update({ llm_status: null }).eq("id", 1).not("llm_status", "is", null);
    } else if (BLOCKING.includes(err.code)) {
      await db()
        .from("settings")
        .update({ llm_status: { code: err.code, message: friendlyLlmMessage(err.code, "parent"), detail: err.message.slice(0, 300), at: new Date().toISOString() } })
        .eq("id", 1);
    }
  } catch {
    // status is best-effort
  }
}

export async function getLlmStatus(): Promise<{ code: LlmError["code"]; message: string; at: string } | null> {
  const { data } = await db().from("settings").select("llm_status").eq("id", 1).maybeSingle();
  return (data?.llm_status as { code: LlmError["code"]; message: string; at: string } | null) ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type SystemBlocks = Anthropic.TextBlockParam[];

export type StructuredCall<S extends z.ZodType> = {
  purpose: string;
  tier: Tier;
  promptVersion: string;
  system: SystemBlocks;
  content: string | Anthropic.ContentBlockParam[];
  schema: S;
  effort?: Effort;
  maxTokens?: number;
  timeoutMs?: number;
  /** The practice set this call is for, so what each set cost is on record. */
  setId?: string | null;
  /** The JSON as it is written, for showing a reply while it is still coming. It is not validated yet. */
  onDelta?: (delta: string) => void;
  /** The request is being made again: anything received through onDelta belongs to a reply that was dropped. */
  onRetry?: () => void;
};

/** One request, JSON back, validated against the zod schema before anything is stored. */
export async function callStructured<S extends z.ZodType>(call: StructuredCall<S>): Promise<z.infer<S>> {
  const model = modelFor(call.tier);
  const attempts = 3;
  let last: LlmError | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      if (attempt > 0) call.onRetry?.();
      await assertBudget(call.purpose);
      const stream = anthropic().messages.stream(
        {
          model,
          max_tokens: call.maxTokens ?? 16000,
          system: call.system,
          messages: [{ role: "user", content: call.content }],
          output_config: { effort: call.effort ?? "medium", format: zodOutputFormat(call.schema) },
        },
        { timeout: call.timeoutMs ?? 240_000 },
      );
      if (call.onDelta) stream.on("text", call.onDelta);
      const message = await stream.finalMessage();
      await logUsage(call.purpose, model, call.promptVersion, message.usage, call.setId);
      if (message.stop_reason === "refusal") throw new LlmError("refusal", `${call.purpose}: the model declined the request`);
      if (message.stop_reason !== "end_turn") {
        throw new LlmError("bad_output", `${call.purpose}: stopped with ${message.stop_reason}`, true);
      }
      let text = "";
      for (const block of message.content) if (block.type === "text") text = block.text;
      if (!text) throw new LlmError("bad_output", `${call.purpose}: empty reply`, true);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new LlmError("bad_output", `${call.purpose}: reply was not valid JSON`, true);
      }
      const parsed = call.schema.safeParse(json);
      if (!parsed.success) {
        throw new LlmError("bad_output", `${call.purpose}: ${z.prettifyError(parsed.error).slice(0, 400)}`, true);
      }
      await setStatus(null);
      return parsed.data;
    } catch (e) {
      last = classifyLlmError(e);
      if (!last.retryable || attempt === attempts - 1) break;
      await sleep(800 * 2 ** attempt);
    }
  }
  await setStatus(last);
  throw last ?? new LlmError("unknown", "LLM call failed");
}

export type StreamCall = {
  purpose: string;
  tier: Tier;
  promptVersion: string;
  system: SystemBlocks;
  messages: Anthropic.MessageParam[];
  tool: Anthropic.Tool;
  onText: (delta: string) => void;
  effort?: Effort;
  maxTokens?: number;
};

/**
 * Streamed reply plus one hidden tool call. Only text deltas reach onText;
 * the tool input (the verdict) is returned to the server caller and never
 * forwarded to the browser.
 */
export async function streamWithTool(call: StreamCall): Promise<{ text: string; toolInput: unknown | null }> {
  const model = modelFor(call.tier);
  try {
    await assertBudget(call.purpose);
    let text = "";
    let toolInput: unknown | null = null;
    const messages = [...call.messages];
    for (let round = 0; round < 2; round++) {
      const stream = anthropic().messages.stream(
        {
          model,
          max_tokens: call.maxTokens ?? 4000,
          system: call.system,
          messages,
          tools: [call.tool],
          tool_choice: { type: "auto", disable_parallel_tool_use: true },
          output_config: { effort: call.effort ?? "medium" },
        },
        { timeout: 90_000 },
      );
      stream.on("text", (delta) => {
        text += delta;
        call.onText(delta);
      });
      const message = await stream.finalMessage();
      await logUsage(call.purpose, model, call.promptVersion, message.usage);
      if (message.stop_reason === "refusal") throw new LlmError("refusal", "the model declined the request");
      const toolUse =
        message.stop_reason === "tool_use"
          ? message.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
          : undefined;
      if (toolUse) toolInput = toolUse.input;
      // The model sometimes records the verdict before writing. Ask once for the reply.
      if (toolUse && text.trim() === "" && round === 0) {
        messages.push({ role: "assistant", content: message.content });
        messages.push({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: toolUse.id, content: "Recorded. Now write your reply to the student." }],
        });
        continue;
      }
      break;
    }
    await setStatus(null);
    return { text, toolInput };
  } catch (e) {
    const err = classifyLlmError(e);
    await setStatus(err);
    throw err;
  }
}

export { LlmError };

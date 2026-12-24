import { render } from "@react-email/render";
import type { ReactElement } from "react";
import { Resend } from "resend";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/ingest/hash";
import { db } from "@/lib/supabase/admin";

export type SendResult = "sent" | "already_sent" | "no_provider" | "failed";

/**
 * Send an email at most once. The reminders_log row is written first, under a
 * unique content hash, so a second run with the same identity is a no-op.
 */
export async function sendOnce(input: { kind: string; to: string; subject: string; identity: string[]; body: ReactElement }): Promise<SendResult> {
  const key = env.resendKey();
  const base = sha256([input.kind, input.to, ...input.identity].join("|"));
  const hash = key ? base : `dry:${base}`;
  const { error } = await db()
    .from("reminders_log")
    .insert({ kind: input.kind, recipient: input.to, subject: input.subject, content_hash: hash, status: key ? "sending" : "not_sent_no_provider" });
  if (error) {
    if (/duplicate|unique/i.test(error.message)) return "already_sent";
    throw new Error(`reminders_log: ${error.message}`);
  }
  if (!key) return "no_provider";
  try {
    const html = await render(input.body);
    const res = await new Resend(key).emails.send({ from: env.emailFrom(), to: input.to, subject: input.subject, html });
    if (res.error) throw new Error(res.error.message);
    await db().from("reminders_log").update({ status: "sent", provider_id: res.data?.id ?? null }).eq("content_hash", hash);
    return "sent";
  } catch (e) {
    // free the hash so the next run can try again
    await db()
      .from("reminders_log")
      .update({ status: `failed: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`, content_hash: `failed:${base}:${Date.now()}` })
      .eq("content_hash", hash);
    return "failed";
  }
}

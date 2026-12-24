import { render } from "@react-email/render";
import type { ReactElement } from "react";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/ingest/hash";
import { db } from "@/lib/supabase/admin";

export type SendResult = "sent" | "already_sent" | "no_provider" | "failed";

/** Which mail service is configured: a Gmail account (app password) first, then Resend. */
export function emailProvider(): "gmail" | "resend" | null {
  if (env.gmailUser() && env.gmailAppPassword()) return "gmail";
  return env.resendKey() ? "resend" : null;
}

async function deliver(provider: "gmail" | "resend", to: string, subject: string, html: string): Promise<string | null> {
  if (provider === "gmail") {
    const user = env.gmailUser()!;
    const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass: env.gmailAppPassword()! } });
    const info = await transport.sendMail({ from: `Study Coach <${user}>`, to, subject, html });
    return info.messageId ?? null;
  }
  const res = await new Resend(env.resendKey()!).emails.send({ from: env.emailFrom(), to, subject, html });
  if (res.error) throw new Error(res.error.message);
  return res.data?.id ?? null;
}

/**
 * Send an email at most once. The reminders_log row is written first, under a
 * unique content hash, so a second run with the same identity is a no-op.
 */
export async function sendOnce(input: { kind: string; to: string; subject: string; identity: string[]; body: ReactElement }): Promise<SendResult> {
  const key = emailProvider();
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
    const id = await deliver(key, input.to, input.subject, html);
    await db().from("reminders_log").update({ status: "sent", provider_id: id }).eq("content_hash", hash);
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

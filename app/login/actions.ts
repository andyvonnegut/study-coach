"use server";

import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ensureProfile } from "@/lib/auth";
import { env } from "@/lib/env";
import { userClient } from "@/lib/supabase/server";

export type LoginState = { step: "email" | "code"; email: string; message: string | null; error: string | null };

const safeNext = (next: string) => (next.startsWith("/") && !next.startsWith("//") ? next : "/");

/**
 * Start Google sign-in. The app talks to Google itself (the client secret stays
 * in this app's environment) and hands the resulting ID token to Supabase in
 * /auth/google/callback, where ALLOWED_EMAILS decides who gets in.
 */
export async function signInWithGoogle(form: FormData) {
  const next = safeNext(String(form.get("next") ?? "/"));
  const clientId = env.googleClientId();
  if (!clientId || !env.googleClientSecret()) redirect("/login?error=google");
  const h = await headers();
  const origin = h.get("origin") ?? env.appUrl();
  const state = randomBytes(24).toString("hex");
  const nonce = randomBytes(24).toString("hex");
  const jar = await cookies();
  jar.set("g_oauth", JSON.stringify({ state, nonce, next }), {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax",
    path: "/auth/google",
    maxAge: 600,
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${origin}/auth/google/callback`,
    response_type: "code",
    scope: "openid email",
    state,
    // Supabase compares the token's nonce with the SHA-256 of the one we give it.
    nonce: createHash("sha256").update(nonce).digest("hex"),
    prompt: "select_account",
  }).toString();
  redirect(url.toString());
}

export async function sendLink(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = z.string().trim().toLowerCase().email().safeParse(form.get("email"));
  if (!parsed.success) return { step: "email", email: "", message: null, error: "Enter a valid email address." };
  const email = parsed.data;
  const next = safeNext(String(form.get("next") ?? "/"));
  // Same reply whether or not the address is on the list.
  const sent: LoginState = { step: "code", email, message: "If that address is allowed, a sign-in email is on its way. Tap the link in it, or type the code here.", error: null };
  if (!env.allowedEmails().has(email)) return sent;

  const h = await headers();
  const origin = h.get("origin") ?? env.appUrl();
  const supabase = await userClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}` },
  });
  if (error) return { step: "email", email, message: null, error: /rate|seconds/i.test(error.message) ? "Please wait a minute before asking for another email." : "Could not send the email. Try again." };
  return sent;
}

export async function verifyCode(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const token = String(form.get("code") ?? "").replace(/\s/g, "");
  const next = safeNext(String(form.get("next") ?? "/"));
  const role = env.allowedEmails().get(email);
  const fail: LoginState = { step: "code", email, message: null, error: "That code didn't work. Check it, or ask for a new email." };
  if (!role || !/^\d{6,8}$/.test(token)) return fail;
  const supabase = await userClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error || !data.user) return fail;
  await ensureProfile(data.user.id, email, role);
  redirect(role === "parent" && next === "/" ? "/parent" : next);
}

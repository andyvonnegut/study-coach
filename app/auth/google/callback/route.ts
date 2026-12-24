import { NextResponse, type NextRequest } from "next/server";
import { ensureProfile } from "@/lib/auth";
import { env } from "@/lib/env";
import { db } from "@/lib/supabase/admin";
import { userClient } from "@/lib/supabase/server";

/** Google sends the browser back here. Swap the code for an ID token, then sign in to Supabase with it. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, url.origin));
    res.cookies.set("g_oauth", "", { path: "/auth/google", maxAge: 0 });
    return res;
  };

  let saved: { state?: string; nonce?: string; next?: string } = {};
  try {
    saved = JSON.parse(request.cookies.get("g_oauth")?.value ?? "{}");
  } catch {
    // treated as a missing cookie below
  }
  const code = url.searchParams.get("code");
  const clientId = env.googleClientId();
  const clientSecret = env.googleClientSecret();
  if (!code || !saved.state || !saved.nonce || saved.state !== url.searchParams.get("state") || !clientId || !clientSecret) {
    return to("/login?error=google");
  }

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${url.origin}/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  }).catch(() => null);
  const tokens = tokenRes?.ok ? ((await tokenRes.json().catch(() => null)) as { id_token?: string } | null) : null;
  if (!tokens?.id_token) return to("/login?error=google");

  // Supabase verifies the token's signature, audience and nonce itself.
  const supabase = await userClient();
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: "google", token: tokens.id_token, nonce: saved.nonce });
  const user = data?.user;
  if (error || !user?.email) return to("/login?error=google");

  const role = env.allowedEmails().get(user.email.toLowerCase());
  if (!role) {
    await supabase.auth.signOut();
    // Google will sign anyone in; don't keep accounts for people who aren't on the list.
    await db().auth.admin.deleteUser(user.id).catch(() => undefined);
    return to("/login?error=not_allowed");
  }
  await ensureProfile(user.id, user.email, role);
  const next = saved.next && saved.next.startsWith("/") && !saved.next.startsWith("//") ? saved.next : "/";
  return to(role === "parent" && next === "/" ? "/parent" : next);
}

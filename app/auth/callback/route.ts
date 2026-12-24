import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { ensureProfile } from "@/lib/auth";
import { env } from "@/lib/env";
import { db } from "@/lib/supabase/admin";
import { userClient } from "@/lib/supabase/server";

/** Lands here from the sign-in email. Handles both link styles Supabase can send. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = url.searchParams.get("next") ?? "/";
  const to = (path: string) => NextResponse.redirect(new URL(path, url.origin));
  const supabase = await userClient();

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = (url.searchParams.get("type") ?? "email") as EmailOtpType;
  const result = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
      : null;
  const user = result?.data.user;
  if (!result || result.error || !user?.email) return to("/login?error=link");

  const role = env.allowedEmails().get(user.email.toLowerCase());
  if (!role) {
    await supabase.auth.signOut();
    // Google will sign anyone in; don't keep accounts for people who aren't on the list.
    await db().auth.admin.deleteUser(user.id).catch(() => undefined);
    return to("/login?error=not_allowed");
  }
  await ensureProfile(user.id, user.email, role);
  const safe = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return to(role === "parent" && safe === "/" ? "/parent" : safe);
}

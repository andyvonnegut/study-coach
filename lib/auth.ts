import { redirect } from "next/navigation";
import { userClient } from "@/lib/supabase/server";
import { db } from "@/lib/supabase/admin";
import { env, type Role } from "@/lib/env";
import type { Profile } from "@/lib/types";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** The signed-in, allow-listed user, or null. */
export async function currentProfile(): Promise<Profile | null> {
  const supabase = await userClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user?.email) return null;
  const role = env.allowedEmails().get(user.email.toLowerCase());
  if (!role) return null;
  const { data: profile } = await db().from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (profile && profile.role === role) return profile as Profile;
  return ensureProfile(user.id, user.email, role);
}

export const DEFAULT_PREFS: Record<Role, Record<string, unknown>> = {
  student: { enabled: true, time: "16:00", days: [1, 2, 3, 4, 5] },
  parent: { enabled: true, digest_day: 0, digest_time: "18:00", alerts: true },
};

export async function ensureProfile(id: string, email: string, role: Role): Promise<Profile> {
  const { data: existing } = await db().from("profiles").select("*").eq("id", id).maybeSingle();
  if (existing) {
    if (existing.role !== role) await db().from("profiles").update({ role }).eq("id", id);
    return { ...(existing as Profile), role };
  }
  const row = {
    id,
    email: email.toLowerCase(),
    role,
    display_name: email.split("@")[0],
    reminder_prefs: DEFAULT_PREFS[role],
  };
  const { data, error } = await db().from("profiles").insert(row).select("*").single();
  if (error) throw new Error(`profile: ${error.message}`);
  return data as Profile;
}

/** For pages: redirect to login (or the right home) when the role does not fit. */
export async function requirePage(role: Role): Promise<Profile> {
  const profile = await currentProfile();
  if (!profile) redirect("/login");
  if (profile.role !== role) redirect(profile.role === "parent" ? "/parent" : "/");
  return profile;
}

/** For route handlers and server actions: throw instead of redirecting. */
export async function requireApi(role: Role): Promise<Profile> {
  const profile = await currentProfile();
  if (!profile) throw new HttpError(401, "Please sign in.");
  if (profile.role !== role) throw new HttpError(403, "Not allowed.");
  return profile;
}

export function bearerOk(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!given || given.length !== secret.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ secret.charCodeAt(i);
  return diff === 0;
}

/** The Classroom collector may sign with its own token (CLASSROOM_INGEST_TOKEN) or with INGEST_TOKEN. */
export function collectorOk(request: Request): boolean {
  const own = env.classroomToken();
  if (own && own.length >= 24 && bearerOk(request, own)) return true;
  return bearerOk(request, env.ingestToken());
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
  console.error(e);
  const message = e instanceof Error ? e.message : "Something went wrong.";
  return Response.json({ error: message }, { status: 500 });
}

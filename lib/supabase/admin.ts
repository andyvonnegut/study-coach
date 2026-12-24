import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

let client: SupabaseClient | null = null;

/** Service-role client. Server only: bypasses RLS, so callers must check the user's role first. */
export function db(): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("admin client used in the browser");
  if (!client) {
    client = createClient(env.supabaseUrl(), env.supabaseServiceKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export const BUCKET = "uploads";

/** Throw on a Supabase error, return the data. */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what = "query"): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

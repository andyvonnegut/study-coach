// Checks a freshly migrated database: tables exist, the bucket is private, and
// the public (anon) key can read nothing sensitive.
//   node --env-file=.env.local scripts/check-db.mjs
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });

const TABLES = ["profiles", "settings", "classes", "imports", "assignments", "class_context", "skills", "question_sets", "questions", "question_secrets", "sessions", "attempts", "messages", "mastery", "reminders_log", "job_runs", "llm_usage"];
let bad = 0;
const fail = (m) => { bad++; console.log("FAIL", m); };

for (const t of TABLES) {
  const a = await admin.from(t).select("*", { count: "exact", head: true });
  if (a.error) fail(`${t}: ${a.error.message}`);
  const b = await anon.from(t).select("*").limit(5);
  if (!b.error && (b.data ?? []).length > 0) fail(`${t}: readable without signing in (${b.data.length} rows)`);
  console.log(`${t.padEnd(16)} rows=${a.count ?? "?"} signed-out sees=${b.error ? "denied" : (b.data ?? []).length}`);
}

const { data: buckets, error } = await admin.storage.listBuckets();
if (error) fail(`buckets: ${error.message}`);
const uploads = (buckets ?? []).find((b) => b.name === "uploads");
if (!uploads) fail("bucket 'uploads' is missing");
else if (uploads.public) fail("bucket 'uploads' is public");
else console.log("bucket uploads: private");

const w = await anon.from("classes").insert({ name: "should not be allowed" }).select("id");
if (!w.error && (w.data ?? []).length) fail("anon key could insert a class");
else console.log("signed-out insert: denied");

console.log(bad ? `${bad} problem(s)` : "database looks right");
process.exit(bad ? 1 : 0);

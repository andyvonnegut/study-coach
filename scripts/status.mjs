// Prints a short status of the database: sets, question checks, runs, spend.
//   node --env-file=.env.local scripts/status.mjs
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const rows = async (t, cols = "*") => (await db.from(t).select(cols)).data ?? [];

const sets = await rows("question_sets", "id,title,status,needs_parent_review,review_note,kind");
const questions = await rows("questions", "set_id,verification_status,type,is_spare");
for (const s of sets) {
  const q = questions.filter((x) => x.set_id === s.id);
  const n = (st) => q.filter((x) => x.verification_status === st).length;
  console.log(`[${s.status}${s.needs_parent_review ? ", needs review" : ""}] ${s.title}: ${n("verified")} verified, ${n("failed")} dropped, ${n("pending")} unchecked`);
  if (s.review_note) console.log(`    note: ${s.review_note}`);
}
const types = {};
for (const q of questions) types[q.type] = (types[q.type] ?? 0) + 1;
console.log("question types:", JSON.stringify(types));

const usage = await rows("llm_usage", "purpose,cost_usd,day");
const today = new Date().toISOString().slice(0, 10);
const by = {};
for (const u of usage.filter((u) => u.day === today)) by[u.purpose] = (by[u.purpose] ?? 0) + Number(u.cost_usd);
console.log("spend today:", Object.entries(by).map(([k, v]) => `${k} $${v.toFixed(2)}`).join(", ") || "none", "| total $" + Object.values(by).reduce((a, b) => a + b, 0).toFixed(2));

const runs = (await db.from("job_runs").select("trigger,status,error,started_at").order("started_at", { ascending: false }).limit(5)).data ?? [];
for (const r of runs) console.log(`run ${r.started_at.slice(0, 16)} ${r.trigger} ${r.status}${r.error ? " :: " + r.error : ""}`);
console.log("counts:", JSON.stringify({ classes: (await rows("classes", "id")).length, imports: (await rows("imports", "id")).length, assignments: (await rows("assignments", "id")).length, contexts: (await rows("class_context", "id")).length, profiles: (await rows("profiles", "id")).length }));

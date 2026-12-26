import Link from "next/link";
import { ActionForm, Submit } from "@/components/Forms";
import { Badge, Card, Empty, H2, input, label } from "@/components/ui";
import { DEFAULT_PREFS, requirePage } from "@/lib/auth";
import { classroomFreshness } from "@/lib/classroom/fresh";
import { emailProvider } from "@/lib/email";
import { env } from "@/lib/env";
import { spentThisMonthUsd } from "@/lib/llm";
import type { JobRun } from "@/lib/pipeline/run";
import { db, must } from "@/lib/supabase/admin";
import type { Profile } from "@/lib/types";
import { allowance, DEFAULT_DAILY_USD } from "@/lib/practice/limit";
import { saveProfile, savePracticeLimit, saveSources } from "../actions";
import { RunNow } from "./RunNow";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SettingsPage() {
  const viewer = await requirePage("parent");
  const [people, config, jobs, spent, classroom] = await Promise.all([
    db().from("profiles").select("*").order("role", { ascending: false }),
    db().from("settings").select("sheet_csv_url, ics_url, asked_sets_daily_usd").eq("id", 1).maybeSingle(),
    db().from("job_runs").select("*").order("started_at", { ascending: false }).limit(10),
    spentThisMonthUsd(),
    classroomFreshness(),
  ]);
  const profiles = must(people, "profiles") as Profile[];
  const settings = must(config, "settings");
  const runs = must(jobs, "runs") as JobRun[];
  const student = profiles.find((p) => p.role === "student");
  const asked = student ? await allowance(student.id, student.timezone) : null;
  const allowed = [...env.allowedEmails()];
  const waiting = allowed.filter(([email]) => !profiles.some((p) => p.email === email));
  const hasMail = emailProvider() !== null;
  const tz = viewer.timezone ?? "America/New_York";
  const at = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const incomplete = classroom.last?.ok === false || !!classroom.lastOk?.problems.length;
  const link = "font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2";
  const summary = "cursor-pointer font-semibold text-stone-800";

  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
      <Card>
        <H2><span id="classroom" className="scroll-mt-6">Google Classroom</span>{" "}
          {!classroom.configured ? <Badge>No updates yet</Badge> : classroom.stale ? <Badge tone="red">Out of date</Badge>
            : incomplete ? <Badge tone="amber">Incomplete</Badge> : <Badge tone="green">Up to date</Badge>}
        </H2>
        <div className="space-y-2 text-sm text-stone-700">
          {classroom.lastOk ? (
            <p>Last successful update <strong>{at(classroom.lastOk.received_at)}</strong> · {classroom.lastOk.courses} classes · {classroom.lastOk.items} items ({classroom.lastOk.created} new, {classroom.lastOk.updated} changed).</p>
          ) : (
            <p>For automatic updates, choose one setup method below. You can also <Link href="/parent/add" className={link}>add schoolwork</Link> by pasting an assignment or uploading a picture.</p>
          )}
          {(classroom.stale || incomplete) && (
            <p className="text-amber-900">Some work may be missing. {classroom.last?.collector === "browser"
              ? "Check that the computer is awake and the student is signed in."
              : "Check the latest Classroom update and try the setup steps below."}</p>
          )}
          {classroom.configured && (
            <details>
              <summary className="cursor-pointer font-medium">Update details{classroom.last?.ok === false && " · Last attempt failed"}</summary>
              <p className="mt-2">{classroom.last?.collector === "browser" ? "Home computer" : classroom.last?.collector === "apps_script" ? "Google Apps Script" : "Classroom"} · {classroom.last && at(classroom.last.received_at)}</p>
              <p>{classroom.what ?? classroom.last?.error}</p>
              <ul className="ml-5 list-disc">{classroom.lastOk?.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              <p>Parents get an alert if the daily check finds no successful update in the past 20 hours.</p>
            </details>
          )}
          <details>
            <summary className="cursor-pointer font-medium text-indigo-700">Set up Classroom updates</summary>
            <div className="mt-2 space-y-3">
              <p>Choose the student’s Google account if the school allows Apps Script, or a Mac that stays on. Both use the setup files included with Study Coach.</p>
              <details>
                <summary className="cursor-pointer font-medium">Use Google Apps Script</summary>
                <ol className="ml-5 mt-1 list-decimal space-y-1">
                  <li>Sign in as the student at <a className={link} href="https://script.google.com" target="_blank" rel="noreferrer">Google Apps Script</a>. Create a project and copy both files from <code>collectors/apps-script</code>. Enable the manifest in Project Settings.</li>
                  <li>Run <code>probe</code> and check for the student’s courses. If the school blocks access, use the Mac option.</li>
                  <li>In Script properties, set <code>APP_URL</code> and <code>INGEST_TOKEN</code> using the app’s configured address and private token. Run <code>dryRun</code> to check the list, then <code>run</code> to send it and <code>install</code> to schedule updates.</li>
                </ol>
              </details>
              <details>
                <summary className="cursor-pointer font-medium">Use a Mac at home</summary>
                <ol className="ml-5 mt-1 list-decimal space-y-1">
                  <li>In the Study Coach project, set <code>CLASSROOM_APP_URL</code> and <code>CLASSROOM_INGEST_TOKEN</code> in <code>.env.local</code>.</li>
                  <li>Run <code>npm run classroom -- login</code>, sign in as the student, then close the browser window.</li>
                  <li>Run <code>npm run classroom</code> once, then <code>npm run classroom -- install</code> to schedule updates.</li>
                </ol>
              </details>
              <p>Reload Settings and check the last successful update and class count. Open <Link className={link} href="/parent/classwork">Classwork</Link> to confirm the latest posts.</p>
              <p>Classroom sends updates separately. The Run now button only processes work already available to Study Coach and its saved sources.</p>
            </div>
          </details>
          {classroom.lastOk && <Link className={link} href="/parent/classwork">Check Classwork</Link>}
        </div>
      </Card>

      <Card>
        <H2>Family and notifications</H2>
        {!hasMail && <p className="mb-3 text-sm text-amber-800">Email delivery is off. You can still preview messages.</p>}
        <div className="space-y-6">
          {profiles.map((p) => {
            const prefs = { ...DEFAULT_PREFS[p.role], ...p.reminder_prefs } as Profile["reminder_prefs"];
            return (
              <ActionForm key={p.id} action={saveProfile} className="space-y-3">
                <input type="hidden" name="id" value={p.id} />
                <p className="font-medium">{p.role === "student" ? "Student" : "Parent"} <span className="font-normal text-stone-500">· {p.email}</span></p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div><label className={label} htmlFor={`n-${p.id}`}>Name</label><input id={`n-${p.id}`} name="display_name" defaultValue={p.display_name} className={input} /></div>
                  <div><label className={label} htmlFor={`z-${p.id}`}>Time zone</label><input id={`z-${p.id}`} name="timezone" defaultValue={p.timezone} className={input} /></div>
                  {p.role === "student" ? (
                    <div>
                      <input type="hidden" name="time" value={prefs.time ?? "16:00"} />
                      <label className={label} htmlFor={`g-${p.id}`}>Grade</label>
                      <input id={`g-${p.id}`} name="grade_level" type="number" min={1} max={12} defaultValue={p.grade_level ?? ""} className={input} />
                      <p className="mt-1 text-xs text-stone-500">The tutor uses this grade for homework feedback.</p>
                    </div>
                  ) : (
                    <div>
                      <label className={label} htmlFor={`dd-${p.id}`}>Weekly digest day</label>
                      <select id={`dd-${p.id}`} name="digest_day" defaultValue={String(prefs.digest_day ?? 0)} className={input}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
                    </div>
                  )}
                </div>
                {p.role === "student" ? (
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={prefs.enabled !== false} className="h-4 w-4 accent-indigo-600" />Send the daily 3 PM email</label>
                ) : (
                  <div className="space-y-3 text-sm">
                    <label className="flex items-center gap-2"><input type="checkbox" name="daily_enabled" defaultChecked={(prefs.daily_enabled ?? prefs.enabled) !== false} className="h-4 w-4 shrink-0 accent-indigo-600" />Daily homework update</label>
                    <label className="flex items-center gap-2"><input type="checkbox" name="weekly_enabled" defaultChecked={(prefs.weekly_enabled ?? prefs.enabled) !== false} className="h-4 w-4 shrink-0 accent-indigo-600" />Weekly progress digest</label>
                    <label className="flex items-center gap-2"><input type="checkbox" name="alerts" defaultChecked={prefs.alerts !== false} className="h-4 w-4 shrink-0 accent-indigo-600" />Alerts for failed imports, tutor pauses and practice sets needing review</label>
                  </div>
                )}
                <Submit secondary>Save</Submit>
              </ActionForm>
            );
          })}
          {waiting.map(([email, role]) => <p key={email} className="text-sm text-stone-600">{role === "student" ? "Student" : "Parent"} · {email} has not signed in yet. {role === "student" ? "After the first sign-in, set the student’s grade here." : "Default notifications apply until then."}</p>)}
        </div>
        <p className="mt-4 text-sm text-stone-500">Daily updates are scheduled for 3 PM Eastern. The weekly digest goes out during the daily run on the selected day in the student’s time zone. That run is scheduled for 2:30 PM Eastern. Delivery times can vary. <Link href="/parent/email" className={link}>Preview daily email</Link></p>
      </Card>

      <Card>
        <H2>Practice limits</H2>
        <p className="mb-3 text-sm text-stone-600">Set the daily budget for practice the student requests from lessons. Enter $0 to pause new requests. Automatic practice stays on for classes that have it enabled.</p>
        <ActionForm action={savePracticeLimit} className="flex flex-wrap items-end gap-3">
          <div><label className={label} htmlFor="asked">Dollars a day</label><input id="asked" name="asked_sets_daily_usd" type="number" min={0} max={100} required step="0.01" defaultValue={asked?.limit ?? settings?.asked_sets_daily_usd ?? DEFAULT_DAILY_USD} className={`${input} w-28`} /></div>
          <Submit secondary>Save limit</Submit>
        </ActionForm>
        <div className="mt-3 space-y-1 text-sm text-stone-600 tabular-nums">
          {asked && <p>Student requests today · ${asked.spent.toFixed(2)} of ${asked.limit.toFixed(2)}</p>}
          <p>All tutoring this month · ${spent.toFixed(2)} of ${env.monthlySpendCapUsd().toFixed(2)}</p>
        </div>
      </Card>

      <Card>
        <H2>Advanced settings</H2>
        <div className="divide-y divide-stone-200 text-sm">
          <details className="pb-3">
            <summary id="run" className={summary}>Daily run and manual start</summary>
            <p className="my-3 text-stone-600">Run now processes saved imports, checks the sources below and prepares practice. It can use the tutoring budget and send alerts or the weekly digest. It does not fetch Google Classroom updates.</p>
            <RunNow />
          </details>
          <details className="py-3">
            <summary className={summary}>Spreadsheet and calendar sources</summary>
            <p className="my-3 text-stone-600">Each run reads the saved links. Clear a field to stop reading that source.</p>
            <ActionForm action={saveSources} className="space-y-3">
              <div><label className={label} htmlFor="sheet">Published Google Sheet (CSV link)</label><input id="sheet" name="sheet_csv_url" defaultValue={settings?.sheet_csv_url ?? ""} className={input} placeholder="https://docs.google.com/spreadsheets/d/e/…/pub?output=csv" /></div>
              <div><label className={label} htmlFor="ics">Calendar (ICS link)</label><input id="ics" name="ics_url" defaultValue={settings?.ics_url ?? ""} className={input} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" /></div>
              <Submit secondary>Save sources</Submit>
            </ActionForm>
          </details>
          <details className="py-3">
            <summary className={summary}>Email setup</summary>
            <p className="mt-2">Use Gmail with <code>GMAIL_USER</code> and <code>GMAIL_APP_PASSWORD</code>, or configure Resend. Sign-in addresses and roles come from <code>ALLOWED_EMAILS</code>. See the project README for setup.</p>
          </details>
          <details className="pt-3">
            <summary className={summary}>Recent runs and errors</summary>
            {runs.length === 0 ? <Empty>No runs yet.</Empty> : (
              <ul className="divide-y divide-stone-100">
                {runs.map((r) => {
                  const errors = Object.entries(r.steps ?? {}).flatMap(([name, s]) => (s?.errors ?? []).map((e) => `${name}: ${e}`));
                  return (
                    <li key={r.id} className="py-2.5 text-sm">
                      <p className="flex flex-wrap items-center gap-2">
                        <Badge tone={r.status === "done" ? "green" : r.status === "failed" ? "red" : "amber"}>{r.status === "partial" ? "more to do" : r.status}</Badge>
                        <span>{new Date(r.started_at).toLocaleString("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" })}</span>
                        <span className="text-stone-500">{r.trigger}</span>
                      </p>
                      <p className="mt-1 text-stone-600">
                        {Object.entries(r.steps ?? {}).map(([name, s]) => {
                          const c = Object.entries(s?.counts ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`).join(", ");
                          return c ? `${name}: ${c}` : null;
                        }).filter(Boolean).join(" · ") || "Nothing to do."}
                      </p>
                      {r.error && <p className="mt-1 text-red-700">{r.error}</p>}
                      {errors.length > 0 && (
                        <details className="mt-1"><summary className="cursor-pointer text-red-700">{errors.length} problem{errors.length > 1 ? "s" : ""}</summary><ul className="ml-5 list-disc text-stone-700">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </details>
        </div>
      </Card>
    </div>
  );
}

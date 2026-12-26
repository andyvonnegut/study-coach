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
import { allowance } from "@/lib/practice/limit";
import { saveProfile, savePracticeLimit, saveSources } from "../actions";
import { RunNow } from "./RunNow";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SettingsPage() {
  await requirePage("parent");
  const profiles = must(await db().from("profiles").select("*").order("role", { ascending: false }), "profiles") as Profile[];
  const settings = (await db().from("settings").select("*").eq("id", 1).maybeSingle()).data as { sheet_csv_url: string | null; ics_url: string | null } | null;
  const runs = must(await db().from("job_runs").select("*").order("started_at", { ascending: false }).limit(10), "runs") as JobRun[];
  const spent = await spentThisMonthUsd();
  const student = profiles.find((p) => p.role === "student");
  const asked = student ? await allowance(student.id, student.timezone) : null;
  const allowed = [...env.allowedEmails()];
  const waiting = allowed.filter(([email]) => !profiles.some((p) => p.email === email));
  const hasMail = emailProvider() !== null;
  const classroom = await classroomFreshness();
  const tz = profiles.find((p) => p.role === "parent")?.timezone ?? "America/New_York";
  const at = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const collector = (c: string | undefined) => (c === "apps_script" ? "the script in the student's Google account" : c === "browser" ? "the computer that reads Classroom" : c ?? "");

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>

      <Card>
        <H2>Daily run</H2>
        <p className="mb-3 text-sm text-stone-600">Reads new imports, updates each class, writes and checks practice, and sends reminders. It runs by itself once a day; this button runs it now. Running it twice never duplicates anything.</p>
        <RunNow />
        <p className="mt-3 text-sm text-stone-600">Claude spend this month: <span className="font-medium tabular-nums">${spent.toFixed(2)}</span> of the ${env.monthlySpendCapUsd().toFixed(2)} monthly limit.</p>
      </Card>

      <Card>
        <H2><span id="classroom">Classroom</span> {classroom.configured && <Badge tone={classroom.stale ? "red" : "green"}>{classroom.stale ? "not read today" : "up to date"}</Badge>}</H2>
        {!classroom.configured ? (
          <p className="text-sm text-stone-600">Nothing reads Google Classroom by itself yet. The README has the two ways to set that up: a script in the student&apos;s Google account, or a scheduled job on a computer at home.</p>
        ) : (
          <div className="space-y-1.5 text-sm text-stone-700">
            <p>
              {classroom.lastOk
                ? <>Last read <span className="font-medium">{at(classroom.lastOk.received_at)}</span> by {collector(classroom.lastOk.collector)}: {classroom.lastOk.courses} classes, {classroom.lastOk.items} items ({classroom.lastOk.created} new, {classroom.lastOk.updated} changed).</>
                : <>Classroom has not been read successfully yet.</>}
            </p>
            {classroom.stale && classroom.what && <p className="text-red-700">{classroom.what} Homework and Classwork show what was there at the last reading.</p>}
            {classroom.last && !classroom.last.ok && !classroom.stale && <p className="text-amber-800">The latest attempt ({at(classroom.last.received_at)}) failed: {classroom.last.error ?? "no reason given"}. It is tried again every hour.</p>}
            {(classroom.lastOk?.problems ?? []).length > 0 && (
              <details>
                <summary className="cursor-pointer text-amber-800">{classroom.lastOk!.problems.length} thing{classroom.lastOk!.problems.length > 1 ? "s" : ""} could not be read fully last time</summary>
                <ul className="ml-5 list-disc text-stone-700">{classroom.lastOk!.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </details>
            )}
            <p className="text-stone-500">Classroom is read three times a day (about 6:00 AM, 2:30 PM and 6:00 PM). If a day is missed, parents get one email saying so.</p>
          </div>
        )}
      </Card>

      <Card>
        <H2>People and emails</H2>
        {!hasMail && <p className="mb-3 text-sm text-amber-800">No mail account is set up (GMAIL_USER and GMAIL_APP_PASSWORD), so emails are logged but not sent. See the README.</p>}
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
                      <p className="mt-1 text-xs text-stone-500">Feedback on homework is judged against this grade.</p>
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
          {waiting.map(([email, role]) => <p key={email} className="text-sm text-stone-600">{role === "student" ? "Student" : "Parent"} · {email} has not signed in yet. Default reminder settings apply until then.</p>)}
        </div>
        <p className="mt-4 text-sm text-stone-500">Daily updates are scheduled for 3 PM Eastern. The weekly digest goes out during the daily run on the selected day in the student’s time zone. That run is scheduled for 2:30 PM Eastern. Delivery times can vary.</p>
      </Card>

      <Card>
        <H2>Practice he asks for</H2>
        <p className="mb-3 text-sm text-stone-600">
          The student can make practice from any lesson, and reviews from several lessons of one class. A set from one lesson (about 10 questions) costs about $0.80 to write and check; a review of a whole term (about 30) about $1.80. This is the most he can spend that way in one day. Sets written by themselves for new lessons are not counted, and the monthly limit above still applies to everything.
        </p>
        <ActionForm action={savePracticeLimit} className="flex flex-wrap items-end gap-3">
          <div><label className={label} htmlFor="asked">Dollars a day</label><input id="asked" name="asked_sets_daily_usd" type="number" min={0} max={100} step="0.5" defaultValue={asked?.limit ?? 4} className={`${input} w-28`} /></div>
          <Submit secondary>Save limit</Submit>
        </ActionForm>
        {asked && <p className="mt-3 text-sm text-stone-600">Used today: <span className="font-medium tabular-nums">${asked.spent.toFixed(2)}</span> of ${asked.limit.toFixed(2)}.</p>}
      </Card>

      <Card>
        <H2>Sources read on each run</H2>
        <ActionForm action={saveSources} className="space-y-3">
          <div><label className={label} htmlFor="sheet">Published Google Sheet (CSV link)</label><input id="sheet" name="sheet_csv_url" defaultValue={settings?.sheet_csv_url ?? ""} className={input} placeholder="https://docs.google.com/spreadsheets/d/e/…/pub?output=csv" /></div>
          <div><label className={label} htmlFor="ics">Calendar (ICS link)</label><input id="ics" name="ics_url" defaultValue={settings?.ics_url ?? ""} className={input} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" /></div>
          <Submit secondary>Save sources</Submit>
        </ActionForm>
      </Card>

      <Card>
        <H2>Recent runs</H2>
        {runs.length === 0 ? <Empty>No runs yet.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {runs.map((r) => {
              const errors = Object.entries(r.steps ?? {}).flatMap(([name, s]) => (s?.errors ?? []).map((e) => `${name}: ${e}`));
              return (
                <li key={r.id} className="py-2.5 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge tone={r.status === "done" ? "green" : r.status === "failed" ? "red" : "amber"}>{r.status === "partial" ? "more to do" : r.status}</Badge>
                    <span>{new Date(r.started_at).toLocaleString("en-US", { timeZone: profiles.find((p) => p.role === "parent")?.timezone ?? "America/New_York", dateStyle: "medium", timeStyle: "short" })}</span>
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
      </Card>
    </div>
  );
}

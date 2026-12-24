import { ActionForm, Submit } from "@/components/Forms";
import { Badge, Card, Empty, H2, input, label } from "@/components/ui";
import { DEFAULT_PREFS, requirePage } from "@/lib/auth";
import { env } from "@/lib/env";
import { spentThisMonthUsd } from "@/lib/llm";
import type { JobRun } from "@/lib/pipeline/run";
import { db, must } from "@/lib/supabase/admin";
import type { Profile } from "@/lib/types";
import { saveProfile, saveSources } from "../actions";
import { RunNow } from "./RunNow";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default async function SettingsPage() {
  await requirePage("parent");
  const profiles = must(await db().from("profiles").select("*").order("role", { ascending: false }), "profiles") as Profile[];
  const settings = (await db().from("settings").select("*").eq("id", 1).maybeSingle()).data as { gdoc_id: string | null; sheet_csv_url: string | null; ics_url: string | null } | null;
  const runs = must(await db().from("job_runs").select("*").order("started_at", { ascending: false }).limit(10), "runs") as JobRun[];
  const spent = await spentThisMonthUsd();
  const allowed = [...env.allowedEmails()];
  const waiting = allowed.filter(([email]) => !profiles.some((p) => p.email === email));
  const hasGoogle = Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const hasResend = Boolean(process.env.RESEND_API_KEY);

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
        <H2>Reminders</H2>
        {!hasResend && <p className="mb-3 text-sm text-amber-800">No email key is set (RESEND_API_KEY), so reminders are logged but not sent.</p>}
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
                    <div><label className={label} htmlFor={`t-${p.id}`}>Reminder time</label><input id={`t-${p.id}`} name="time" type="time" defaultValue={prefs.time ?? "16:00"} className={input} /></div>
                  ) : (
                    <div><label className={label} htmlFor={`t-${p.id}`}>Weekly digest time</label><input id={`t-${p.id}`} name="digest_time" type="time" defaultValue={prefs.digest_time ?? "18:00"} className={input} /></div>
                  )}
                </div>
                {p.role === "student" ? (
                  <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
                    <legend className={label}>Days</legend>
                    {DAYS.map((d, i) => (
                      <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name={`day_${i}`} defaultChecked={(prefs.days ?? [1, 2, 3, 4, 5]).includes(i)} className="h-4 w-4 accent-indigo-600" />{d}</label>
                    ))}
                  </fieldset>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className={label} htmlFor={`dd-${p.id}`}>Digest day</label>
                      <select id={`dd-${p.id}`} name="digest_day" defaultValue={String(prefs.digest_day ?? 0)} className={input}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
                    </div>
                    <label className="flex items-center gap-2 text-sm sm:col-span-2 sm:pt-7"><input type="checkbox" name="alerts" defaultChecked={prefs.alerts !== false} className="h-4 w-4 accent-indigo-600" />Email me the same day when an import fails or a set needs review</label>
                  </div>
                )}
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={prefs.enabled !== false} className="h-4 w-4 accent-indigo-600" />{p.role === "student" ? "Send the afternoon reminder" : "Send the weekly digest"}</label>
                <Submit secondary>Save</Submit>
              </ActionForm>
            );
          })}
          {waiting.map(([email, role]) => <p key={email} className="text-sm text-stone-600">{role === "student" ? "Student" : "Parent"} · {email} has not signed in yet. Default reminder settings apply until then.</p>)}
        </div>
        <p className="mt-4 text-sm text-stone-500">Emails go to the sign-in addresses, which are set in the ALLOWED_EMAILS environment variable. On the free Vercel plan the job runs once a day, so reminders go out when that run finishes rather than at the exact minute; the digest goes out on its day.</p>
      </Card>

      <Card>
        <H2>Sources read on each run</H2>
        <ActionForm action={saveSources} className="space-y-3">
          <div>
            <label className={label} htmlFor="gdoc">Google Doc (link or ID)</label>
            <input id="gdoc" name="gdoc" defaultValue={settings?.gdoc_id ?? ""} className={input} placeholder="https://docs.google.com/document/d/…" />
            <p className={`mt-1 text-sm ${hasGoogle ? "text-stone-500" : "text-amber-800"}`}>{hasGoogle ? "Share the doc (Viewer) with the service account's email address." : "GOOGLE_SERVICE_ACCOUNT_JSON is not set, so the doc can't be read yet. See the README."}</p>
          </div>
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

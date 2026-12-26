import { render } from "@react-email/render";
import { createElement } from "react";
import { ActionForm, Submit } from "@/components/Forms";
import { Card, H2 } from "@/components/ui";
import { DailyUpdate } from "@/emails/DailyUpdate";
import { requirePage } from "@/lib/auth";
import { buildDailyUpdate, dailySubject } from "@/lib/daily";
import { emailProvider } from "@/lib/email";
import { db, must } from "@/lib/supabase/admin";
import { sendMeACopy } from "../actions";

export default async function EmailPreview() {
  const profile = await requirePage("parent");
  const data = await buildDailyUpdate();
  const html = await render(createElement(DailyUpdate, data));
  const provider = emailProvider();
  const log = must(await db().from("reminders_log").select("recipient, status, sent_at, kind").in("kind", ["daily_update", "catch_up", "catch_up_done"]).order("sent_at", { ascending: false }).limit(9), "log") as { recipient: string; status: string; sent_at: string; kind: string }[];
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Daily email</h1>
      <Card>
        <H2>Today&apos;s email, as it stands now</H2>
        <p className="mb-3 text-sm text-stone-600">Parents with daily email enabled receive this update at 3:00 PM Eastern. Students get one shorter plan including catch-up work. Subject: <span className="font-medium">{dailySubject(data)}</span></p>
        {!provider && <p className="mb-3 text-sm text-amber-800">No mail account is set up yet (GMAIL_USER and GMAIL_APP_PASSWORD), so nothing is sent. This preview still shows what would go out.</p>}
        <ActionForm action={sendMeACopy}><Submit secondary>Send a copy to {profile.email} now</Submit></ActionForm>
        <iframe title="Email preview" srcDoc={html} sandbox="" className="mt-4 h-[720px] w-full rounded-xl border border-stone-200 bg-stone-100" />
      </Card>
      <Card>
        <H2>Recently sent</H2>
        {log.length === 0 ? <p className="text-sm text-stone-600">Nothing yet.</p> : (
          <ul className="space-y-1 text-sm">
            {log.map((l, i) => <li key={i}><span className="tabular-nums text-stone-500">{new Date(l.sent_at).toLocaleString("en-US", { timeZone: profile.timezone, dateStyle: "medium", timeStyle: "short" })}</span> · {l.recipient}{l.kind === "daily_update" ? "" : " · catch-up"} · {l.status.replace("not_sent_no_provider", "not sent (no mail account)")}</li>)}
          </ul>
        )}
      </Card>
    </div>
  );
}

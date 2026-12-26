import Link from "next/link";
import { DailyUpdate } from "@/emails/DailyUpdate";
import { render } from "@react-email/render";
import { ActionForm, Submit } from "@/components/Forms";
import { Card, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { buildDailyUpdate, parentDailyMessage } from "@/lib/daily";
import { emailProvider } from "@/lib/email";
import { db, must } from "@/lib/supabase/admin";
import { sendMeACopy } from "../actions";

// Open internal destinations outside the sandboxed preview, without running scripts inside it.
function Preview({ title, html }: { title: string; html: string }) {
  return <iframe title={title} srcDoc={html.replace("<head>", '<head><base target="_blank">')} sandbox="allow-popups allow-popups-to-escape-sandbox" className="mt-4 h-[75dvh] w-full rounded-xl border border-stone-200 bg-stone-100" />;
}

export default async function EmailPreview({ searchParams }: { searchParams: Promise<{ activity?: string }> }) {
  const profile = await requirePage("parent");
  const data = await buildDailyUpdate();
  if ((await searchParams).activity === "full") {
    return (
      <div className="space-y-4">
        <Link className="text-sm text-indigo-700 underline" href="/parent/email">← Daily email</Link>
        <h1 className="text-2xl font-bold tracking-tight">Full activity</h1>
        <p className="text-sm text-stone-600">Only the short summary goes into the parent email.</p>
        <Preview title="Full activity" html={await render(<DailyUpdate {...data} />)} />
      </div>
    );
  }
  const message = parentDailyMessage(data);
  const html = await render(message.body);
  const provider = emailProvider();
  const log = must(await db().from("reminders_log").select("recipient, status, sent_at, kind").in("kind", ["daily_update", "catch_up", "catch_up_done"]).order("sent_at", { ascending: false }).limit(9), "log") as { recipient: string; status: string; sent_at: string; kind: string }[];
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Daily email</h1>
      <Card>
        <H2>Today’s parent email</H2>
        <p className="mb-3 text-sm text-stone-600">Scheduled for 3 PM Eastern when enabled in Settings. Students receive their own version.</p>
        <p className="mb-3 break-words text-sm font-medium">{message.subject}</p>
        {!provider && <p className="mb-3 text-sm text-amber-800">Email delivery is not configured. You can still preview the message.</p>}
        {provider && <ActionForm action={sendMeACopy}><Submit secondary>Send me a test copy</Submit></ActionForm>}
        <Preview title="Email preview" html={html} />
      </Card>
      <Card>
        <H2>Recent activity</H2>
        <Link className="text-sm text-indigo-700 underline" href="/parent/email?activity=full">See all changes, feedback and practice details</Link>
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

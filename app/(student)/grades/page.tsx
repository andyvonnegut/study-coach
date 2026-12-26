import Link from "next/link";
import { Card, Empty, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { studentGrades } from "@/lib/student/grades";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const pageSize = 40;

export default async function Grades({ searchParams }: { searchParams: Promise<{ class?: string; page?: string; source?: string }> }) {
  const profile = await requirePage("student");
  const { history, lastSync, failure, stale } = await studentGrades(profile);
  const params = await searchParams;
  const classes = new Map(history.map((e) => [e.classId, e.course]));
  const active = params.class && classes.has(params.class) ? params.class : "";
  const aspenOnly = Boolean(lastSync && params.source === "aspen");
  const rows = history.filter((e) => (!active || e.classId === active) && (!aspenOnly || e.inAspen));
  const pages = Math.ceil(rows.length / pageSize);
  const page = Math.max(1, Math.min(Number.parseInt(params.page ?? "", 10) || 1, pages));
  function href(n = 1, course = active, only = aspenOnly) {
    const query = new URLSearchParams();
    if (course) query.set("class", course);
    if (only) query.set("source", "aspen");
    if (n > 1) query.set("page", String(n));
    return query.size ? `/grades?${query}` : "/grades";
  }
  const chip = (on: boolean) => `rounded-full border px-3 py-1.5 ${on ? "border-indigo-600 bg-indigo-50 font-medium text-indigo-800" : "border-stone-300"}`;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Grades</h1>
        <p className="mt-1 text-sm text-stone-600">
          {lastSync ? `Aspen last checked ${new Date(lastSync).toLocaleString("en-US", { timeZone: profile.timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
            : "Aspen hasn’t synced yet. Your past work is listed here while you wait for grades."}
        </p>
      </div>
      {(stale || failure) && <Notice>{failure === "signed_out" ? "Aspen needs a new sign-in." : "Aspen hasn’t updated recently."} Check Aspen for the latest grades.</Notice>}
      {classes.size > 1 && (
        <nav aria-label="Filter by class" className="flex flex-wrap gap-2 text-sm">
          <Link className={chip(!active)} aria-current={!active ? "page" : undefined} href={href(1, "")}>All classes</Link>
          {[...classes].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => (
            <Link className={chip(active === id)} key={id} aria-current={active === id ? "page" : undefined} href={href(1, id)}>{name}</Link>
          ))}
        </nav>
      )}
      {lastSync && (
        <nav aria-label="Work source" className="flex gap-4 text-sm">
          <Link className={aspenOnly ? "text-indigo-700 underline" : "font-semibold"} aria-current={!aspenOnly ? "page" : undefined} href={href(1, active, false)}>All work</Link>
          <Link className={aspenOnly ? "font-semibold" : "text-indigo-700 underline"} aria-current={aspenOnly ? "page" : undefined} href={href(1, active, true)}>Aspen only</Link>
        </nav>
      )}
      <Card>
        {!rows.length ? <Empty>No past assignments yet.</Empty> : <>
          <div className="mb-2 flex justify-between text-xs font-semibold text-stone-500">
            <span>Past work ({rows.length})</span><span>Aspen grade</span>
          </div>
          <ul className="divide-y divide-stone-100">
            {rows.slice((page - 1) * pageSize, page * pageSize).map((e) => {
              const date = e.due ?? e.posted;
              return (
                <li key={e.key} className="flex items-start justify-between gap-3 py-3 last:pb-0">
                  <div className="min-w-0 wrap-anywhere">
                    <p className="font-medium">{e.url && /^https?:\/\//i.test(e.url)
                      ? <a href={e.url} target="_blank" rel="noreferrer" className="text-indigo-700 underline">{e.title}</a> : e.title}</p>
                    <p className="mt-1 text-sm text-stone-600">{e.course}{date && ` · ${e.due ? "Due" : "Posted"} ${day.format(new Date(date))}`}</p>
                  </div>
                  <p className={`max-w-[40%] shrink-0 text-right text-sm wrap-anywhere tabular-nums ${e.score ? "font-semibold" : "text-stone-500"}`}>
                    {e.inAspen ? e.score ?? "Not graded" : lastSync ? "No Aspen match" : "—"}
                  </p>
                </li>
              );
            })}
          </ul>
        </>}
      </Card>
      {pages > 1 && <nav aria-label="Grade history" className="flex justify-between text-sm">
        <span>{page > 1 && <Link className="text-indigo-700 underline" href={href(page - 1)}>Newer</Link>}</span>
        <span>Page {page} of {pages}</span>
        <span>{page < pages && <Link className="text-indigo-700 underline" href={href(page + 1)}>Older</Link>}</span>
      </nav>}
    </div>
  );
}

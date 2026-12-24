import { Figure } from "@/components/figures/Figure";
import { Markdown } from "@/components/Markdown";
import { addDays, prettyDate } from "@/lib/dates";
import type { ReportItem, ReportLine, WeeklyReport } from "@/lib/reports";

const RESULT: Record<ReportItem["result"], string> = { solved: "Solved", skipped: "Skipped", flagged: "Question set aside", not_solved: "Not solved yet" };
const VERDICT: Record<string, string> = { correct: "Correct", partial: "Partly right", incorrect: "Not right", unclear: "Could not be read" };
const time = (at: string, tz: string) => new Date(at).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function help(i: ReportItem): string {
  const parts: string[] = [];
  if (i.hint_level > 0) parts.push(`hints (level ${i.hint_level} of 3)`);
  if (i.taught) parts.push("worked example");
  return parts.length ? parts.join(", ") : "none";
}

function Transcript({ lines, tz, who }: { lines: ReportLine[]; tz: string; who: string }) {
  return (
    <ol className="space-y-2">
      {lines.map((m, i) => (
        <li key={i} className={`break-inside-avoid rounded-lg border px-3 py-2 text-sm ${m.role === "student" ? "border-indigo-200 bg-indigo-50" : "border-stone-200 bg-stone-50"}`}>
          <p className="text-xs font-semibold text-stone-600">{m.role === "student" ? who : "Tutor"} <span className="font-normal text-stone-500">· {time(m.at, tz)}{m.has_photo ? " · sent a photo of his work" : ""}</span></p>
          {m.role === "tutor" ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap break-words">{m.content}</p>}
        </li>
      ))}
    </ol>
  );
}

/** The teacher-facing report: header, summary table, and an appendix the summary links into. */
export function ReportView({ who, className, from, tz, report }: { who: string; className: string; from: string; tz: string; report: WeeklyReport | null }) {
  const sub = "mt-5 mb-2 break-after-avoid text-sm font-bold uppercase tracking-wide text-stone-600";
  const th = "border-b border-stone-300 px-2 py-2 text-left font-semibold";
  const td = "border-b border-stone-200 px-2 py-2 align-top";
  return (
    <>
      <header className="border-b-2 border-stone-800 pb-3">
        <p className="text-sm font-semibold uppercase tracking-wide text-stone-600">Weekly practice report</p>
        <h1 className="text-2xl font-bold tracking-tight">{who} · {className}</h1>
        <p className="text-stone-700">Week of {prettyDate(from)} to {prettyDate(addDays(from, 6))}</p>
        <p className="mt-2 text-sm text-stone-600">
          This is practice done at home with Study Coach, an AI tutor that asks guiding questions and does not give answers. Every problem below links to an appendix with his scratch work, the full tutor conversation and, where he asked to be taught, the worked example he was shown.
        </p>
      </header>

      {!report || report.items.length === 0 ? (
        <p className="rounded-xl border border-stone-300 bg-white p-4">No practice was recorded for this class in this week.</p>
      ) : (
        <>
          <section aria-labelledby="summary">
            <h2 id="summary" className="mb-2 text-xl font-bold">Summary</h2>
            <p className="mb-3">
              <strong>{report.totals.worked}</strong> problem{report.totals.worked === 1 ? "" : "s"} worked on · <strong>{report.totals.solved}</strong> solved · <strong>{report.totals.first_try}</strong> solved on the first try with no help · <strong>{report.totals.taught}</strong> where he asked for a worked example
            </p>
            <table className="w-full border-collapse bg-white text-sm">
              <caption className="sr-only">Problems worked on this week</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>#</th>
                  <th scope="col" className={th}>Day</th>
                  <th scope="col" className={`${th} w-[34%]`}>Problem</th>
                  <th scope="col" className={th}>Result</th>
                  <th scope="col" className={th}>Tries</th>
                  <th scope="col" className={th}>Help used</th>
                  <th scope="col" className={th}>Appendix</th>
                </tr>
              </thead>
              <tbody>
                {report.items.map((i) => (
                  <tr key={i.anchor} className="break-inside-avoid">
                    <td className={td}>{i.number}</td>
                    <td className={`${td} whitespace-nowrap`}>{prettyDate(i.day)}</td>
                    <td className={td}>
                      <a href={`#${i.anchor}`} className="block text-stone-900 no-underline"><Markdown className="line-clamp-3">{i.question.prompt}</Markdown></a>
                      {i.skill && <p className="mt-0.5 text-xs text-stone-500">{i.skill}</p>}
                    </td>
                    <td className={`${td} whitespace-nowrap font-medium ${i.result === "solved" ? "text-emerald-800" : "text-stone-700"}`}>{RESULT[i.result]}</td>
                    <td className={`${td} whitespace-nowrap`}>{i.result === "solved" ? `Right on try ${Math.max(1, i.tries)}` : `${i.tries} so far`}</td>
                    <td className={td}>{help(i)}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      <a href={`#${i.anchor}`} className="text-indigo-700 underline">Problem {i.number}</a>
                      {i.attempts.some((a) => a.scratch) && <> · <a href={`#${i.anchor}-scratch`} className="text-indigo-700 underline">scratch</a></>}
                      {i.tutor_chat.length > 0 && <> · <a href={`#${i.anchor}-tutor`} className="text-indigo-700 underline">tutor</a></>}
                      {i.taught && <> · <a href={`#${i.anchor}-teaching`} className="text-indigo-700 underline">teaching</a></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section aria-labelledby="appendix" className="break-before-page">
            <h2 id="appendix" className="mb-1 text-xl font-bold">Appendix: the work on each problem</h2>
            {report.items.map((i) => (
              <article key={i.anchor} id={i.anchor} className="mt-6 scroll-mt-4 rounded-xl border border-stone-300 bg-white p-4 print:border-0 print:border-t-2 print:border-stone-800 print:p-0 print:pt-3">
                <div className="break-inside-avoid">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg font-bold">Problem {i.number}</h3>
                  <a href="#summary" className="text-sm text-indigo-700 underline">↑ Back to summary</a>
                </div>
                <p className="text-sm text-stone-600">{prettyDate(i.day)} · {i.set_title}{i.skill ? ` · ${i.skill}` : ""} · {RESULT[i.result]}{i.result === "solved" ? ` on try ${Math.max(1, i.tries)}` : ""} · help used: {help(i)}</p>

                <div className="mt-3 break-inside-avoid rounded-lg bg-stone-50 p-3">
                  <Markdown className="text-base leading-relaxed">{i.question.prompt}</Markdown>
                  {i.question.figure && <div className="mt-2 max-w-md"><Figure spec={i.question.figure} /></div>}
                  {i.question.options && (
                    <ul className="mt-2 space-y-1 text-sm">
                      {i.question.options.map((o) => (
                        <li key={o.id} className="flex gap-2"><span className="font-semibold">{o.id}.</span><span className="min-w-0 flex-1">{o.text && <Markdown>{o.text}</Markdown>}{o.figure && <div className="max-w-xs"><Figure spec={o.figure} /></div>}</span></li>
                      ))}
                    </ul>
                  )}
                </div>
                </div>

                <h4 className={sub}>His answers</h4>
                {i.attempts.length === 0 ? <p className="text-sm text-stone-600">No answer was checked.</p> : (
                  <ol className="space-y-1 text-sm">
                    {i.attempts.map((a, n) => (
                      <li key={n} className="break-inside-avoid"><span className="font-semibold">Try {n + 1}</span> <span className="text-stone-500">({time(a.at, tz)})</span>: <span className="whitespace-pre-wrap break-words">{a.answer || "(no typed answer)"}</span>{a.has_photo ? " [photo of written work]" : ""} — <span className={a.verdict === "correct" ? "font-semibold text-emerald-800" : "font-semibold text-stone-800"}>{VERDICT[a.verdict] ?? a.verdict}</span></li>
                    ))}
                  </ol>
                )}

                <h4 id={`${i.anchor}-scratch`} className={`${sub} scroll-mt-4`}>Scratch work</h4>
                {i.attempts.some((a) => a.scratch) ? (
                  <div className="space-y-2">
                    {i.attempts.map((a, n) => a.scratch && (
                      <div key={n} className="break-inside-avoid">
                        <p className="text-xs text-stone-500">Saved with try {n + 1}</p>
                        <pre className="whitespace-pre-wrap break-words rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 font-mono text-xs">{a.scratch}</pre>
                      </div>
                    ))}
                  </div>
                ) : <p className="text-sm text-stone-600">Nothing was typed in the scratch pad.</p>}

                <h4 id={`${i.anchor}-tutor`} className={`${sub} scroll-mt-4`}>Tutor session</h4>
                {i.tutor_chat.length ? <Transcript lines={i.tutor_chat} tz={tz} who={who} /> : <p className="text-sm text-stone-600">No conversation with the tutor.</p>}

                {i.taught && (
                  <>
                    <h4 id={`${i.anchor}-teaching`} className={`${sub} scroll-mt-4`}>Teaching: the worked example he was shown</h4>
                    {i.teach_example ? (
                      <div className="space-y-2 text-sm">
                        <p className="text-stone-600">He pressed “Teach me”. The tutor wrote a different problem of the same kind and solved it step by step; his own problem was not solved for him.</p>
                        <div className="break-inside-avoid rounded-lg border border-indigo-200 bg-indigo-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-indigo-800">Example problem</p><Markdown>{i.teach_example.problem}</Markdown></div>
                        <ol className="space-y-2">
                          {i.teach_example.steps.map((s, n) => (
                            <li key={n} className="break-inside-avoid rounded-lg border border-stone-200 p-3">
                              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Step {n + 1}</p>
                              {s.ask.trim() && <Markdown className="italic text-stone-600">{s.ask}</Markdown>}
                              <Markdown className="mt-1">{s.work}</Markdown>
                              {s.why.trim() && <Markdown className="mt-1 text-stone-700">{`**Why:** ${s.why}`}</Markdown>}
                            </li>
                          ))}
                        </ol>
                        <div className="break-inside-avoid rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Takeaway</p><Markdown>{i.teach_example.takeaway}</Markdown></div>
                      </div>
                    ) : <p className="text-sm text-stone-600">The example was not kept.</p>}
                    {i.teach_chat.length > 0 && (
                      <>
                        <p className="mt-3 mb-1 text-sm font-semibold">His questions about the example</p>
                        <Transcript lines={i.teach_chat} tz={tz} who={who} />
                      </>
                    )}
                  </>
                )}
              </article>
            ))}
          </section>
        </>
      )}
    </>
  );
}

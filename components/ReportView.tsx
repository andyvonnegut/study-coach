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
          <p className="text-xs font-semibold text-stone-600">{m.role === "student" ? who : "Tutor"} <span className="font-normal text-stone-500">· {time(m.at, tz)}{m.has_photo ? " · sent a photo" : ""}</span></p>
          {m.role === "tutor" ? <Markdown>{m.content}</Markdown> : <p className="whitespace-pre-wrap break-words">{m.content}</p>}
        </li>
      ))}
    </ol>
  );
}

export type ReportProps = { who: string; className: string; from: string; tz: string; report: WeeklyReport | null };
export type Details = { scratch?: boolean; tutor?: boolean; lesson?: boolean; lessonChat?: boolean };

function Summary({ report }: { report: WeeklyReport }) {
  const { worked, solved, first_try, taught } = report.totals;
  const groups = new Map<string, ReportItem[]>();
  for (const item of report.items) {
    const name = item.skill || "Other practice";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(item);
  }
  const topics = [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 4);
  const retry = report.items.filter((item) => item.result === "solved" && item.tries > 1).length;
  const skipped = report.items.filter((item) => item.result === "skipped").length;
  const flagged = report.items.filter((item) => item.result === "flagged").length;
  const open = worked - solved - skipped - flagged;
  const focus = topics.find(([, items]) => items.some((item) => item.result !== "flagged" && (item.result !== "solved" || item.tries > 1 || item.hint_level || item.taught)));
  return (
    <section id="summary" aria-label="Summary" className="space-y-5 print:space-y-4">
      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-stone-100 p-4 sm:grid-cols-4 print:grid-cols-4">
        {[[worked, "Problems worked on"], [solved, "Solved"], [first_try, "Solved on the first try without hints or a lesson"], [taught, "Worked examples used"]].map(([value, label]) => (
          <div key={label} className="flex flex-col-reverse justify-end gap-1">
            <dt className="text-sm text-stone-700">{label}</dt>
            <dd className="text-2xl font-bold text-indigo-900">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <h2 className="text-lg font-bold">Skills practiced</h2>
        {groups.size > topics.length && <p className="text-sm text-stone-600">Showing the four most practiced of {groups.size} topics. Totals cover all topics.</p>}
        <ul className="divide-y divide-stone-200">
          {topics.map(([name, items]) => {
            const successes = items.filter((item) => item.result === "solved");
            const helped = items.filter((item) => item.hint_level || item.taught);
            return (
              <li key={name} className="grid gap-1 py-3 text-sm sm:grid-cols-2 print:grid-cols-2">
                <p className="line-clamp-2 font-semibold">{name}</p>
                <p>{successes.length} of {items.length} solved{helped.length > 0 && ` · Hints or lessons on ${helped.length}`}</p>
              </li>
            );
          })}
        </ul>
      </div>
      {!!(retry || skipped || flagged || open) && (
        <p className="text-sm text-stone-700">{[retry && `${retry} solved after another try`, skipped && `${skipped} skipped`, open && `${open} unfinished`, flagged && `${flagged} set aside for review`].filter(Boolean).join(" · ")}</p>
      )}
      <div className="border-l-4 border-indigo-600 pl-4">
        <h2 className="font-semibold">A question for class</h2>
        <p className="mt-1 text-sm">{focus ? "What first step would you try on a similar problem, and why?" : "How would you explain your approach to a classmate?"}</p>
      </div>
      <p className="border-t border-stone-200 pt-3 text-xs text-stone-600">Home practice with Study Coach, an AI tutor. Each problem counts once per session. Hints and lessons reflect help recorded in the app.</p>
    </section>
  );
}

/** The preview and the printout share one document. Unselected examples and details never render here. */
export function ReportView({ who, className, from, tz, report, selected = {} }: ReportProps & { selected?: Record<string, Details> }) {
  const sub = "mt-5 mb-2 break-after-avoid text-sm font-bold uppercase tracking-wide text-stone-600";
  const included = report?.items.filter((item) => selected[item.anchor]) ?? [];
  const to = addDays(from, 6);
  return (
    <div id="report-preview" className="scroll-mt-4 space-y-5 [overflow-wrap:anywhere] [&_.katex]:whitespace-normal [&_.prose-math_pre]:whitespace-pre-wrap rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 sm:p-6 print:space-y-4 print:p-0 print:shadow-none print:ring-0">
      <header className="border-b-2 border-stone-800 pb-3">
        <p className="text-sm font-semibold uppercase tracking-wide text-stone-600">Weekly practice report</p>
        <h1 className="my-1 line-clamp-2 text-2xl font-bold tracking-tight">{who} · {className}</h1>
        <p className="text-stone-700">{prettyDate(from)}{from.slice(0, 4) !== to.slice(0, 4) && `, ${from.slice(0, 4)}`} – {prettyDate(to)}, {to.slice(0, 4)}</p>
      </header>
      {report?.items.length ? <Summary report={report} /> : (
        <p className="rounded-xl border border-stone-300 bg-white p-4">No practice was recorded for this class in this week.</p>
      )}
      {included.length > 0 && (
        <section aria-labelledby="appendix" className="break-before-page">
          <h2 id="appendix" className="mb-1 text-xl font-bold">Selected examples</h2>
          {included.map((i) => (
            <article key={i.anchor} id={i.anchor} className="mt-6 scroll-mt-4 rounded-xl border border-stone-300 bg-white p-4 print:border-0 print:border-t-2 print:border-stone-800 print:p-0 print:pt-3">
              <div className="break-inside-avoid">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg font-bold">Problem {i.number}</h3>
                  <a href="#summary" className="text-sm text-indigo-700 underline print:hidden">↑ Back to summary</a>
                </div>
                <p className="text-sm text-stone-600">{prettyDate(i.day)} · {i.set_title}{i.skill ? ` · ${i.skill}` : ""} · {RESULT[i.result]}{i.result === "solved" ? ` on try ${Math.max(1, i.tries)}` : ""} · Help used — {help(i)}</p>

                <div className="mt-3 break-inside-avoid rounded-lg bg-stone-50 p-3">
                  <Markdown className="text-base leading-relaxed">{i.question.prompt}</Markdown>
                  {i.question.figure && <div className="mt-2 max-w-md"><Figure spec={i.question.figure} /></div>}
                  {i.question.options && (
                    <ul className="mt-2 space-y-1 text-sm">
                      {i.question.options.map((o) => (
                        <li key={o.id} className="flex gap-2"><span className="font-semibold">{o.id}.</span><div className="min-w-0 flex-1">{o.text && <Markdown>{o.text}</Markdown>}{o.figure && <div className="max-w-xs"><Figure spec={o.figure} /></div>}</div></li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <h4 className={sub}>Answers</h4>
              {i.attempts.length === 0 ? <p className="text-sm text-stone-600">No answer was checked.</p> : (
                <ol className="space-y-1 text-sm">
                  {i.attempts.map((a, n) => (
                    <li key={n} className="break-inside-avoid"><span className="font-semibold">Answer {n + 1}</span> <span className="text-stone-500">({time(a.at, tz)})</span>: <span className="whitespace-pre-wrap break-words">{a.answer || "(no typed answer)"}</span>{a.has_photo ? " [photo of written work]" : ""} — <span className={a.verdict === "correct" ? "font-semibold text-emerald-800" : "font-semibold text-stone-800"}>{VERDICT[a.verdict] ?? a.verdict}</span></li>
                  ))}
                </ol>
              )}

              {selected[i.anchor].scratch && i.attempts.some((a) => a.scratch) && (
                <>
                  <h4 className={sub}>Scratch work</h4>
                  <div className="space-y-2">
                    {i.attempts.map((a, n) => a.scratch && (
                      <div key={n} className="break-inside-avoid">
                        <p className="text-xs text-stone-500">Saved with answer {n + 1}</p>
                        <pre className="whitespace-pre-wrap break-words rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 font-mono text-xs">{a.scratch}</pre>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {selected[i.anchor].tutor && i.tutor_chat.length > 0 && (
                <>
                  <h4 className={sub}>Tutor conversation</h4>
                  <Transcript lines={i.tutor_chat} tz={tz} who={who} />
                </>
              )}
              {selected[i.anchor].lesson && i.teach_example && (
                <>
                  <h4 className={sub}>Worked lesson</h4>
                  <div className="space-y-2 text-sm">
                    <p className="text-stone-600">The tutor demonstrated the method with a different problem.</p>
                    <div className="break-inside-avoid rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-indigo-800">Example problem</p>
                      <Markdown>{i.teach_example.problem}</Markdown>
                      {i.teach_example.figures?.map((spec) => <div key={spec.kind} className="mt-2 max-w-md rounded-lg bg-white p-2"><Figure spec={spec} /></div>)}
                    </div>
                    <ol className="space-y-2">
                      {i.teach_example.steps.map((s, n) => (
                        <li key={n} className="break-inside-avoid rounded-lg border border-stone-200 p-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Step {n + 1}</p>
                          {s.ask.trim() && <Markdown className="italic text-stone-600">{s.ask}</Markdown>}
                          <Markdown className="mt-1">{s.work}</Markdown>
                          {s.why.trim() && <Markdown className="mt-1 text-stone-700">{s.why}</Markdown>}
                        </li>
                      ))}
                    </ol>
                    <div className="break-inside-avoid rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Takeaway</p><Markdown>{i.teach_example.takeaway}</Markdown></div>
                  </div>
                </>
              )}
              {selected[i.anchor].lessonChat && i.teach_chat.length > 0 && (
                <>
                  <h4 className={sub}>Lesson conversation</h4>
                  <Transcript lines={i.teach_chat} tz={tz} who={who} />
                </>
              )}
            </article>
          ))}
        </section>
      )}
    </div>
  );
}

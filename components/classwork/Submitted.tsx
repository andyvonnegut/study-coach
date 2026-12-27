import { Badge, H2 } from "@/components/ui";
import { scoreKind, scoreLabel, type Gradebook } from "@/lib/aspen/score";
import type { Submission } from "@/lib/classroom/submission";
import { statusTone } from "@/lib/classroom/view";

const link = "font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2";

/**
 * What the student handed in, for a parent: Classroom's status and time, the
 * gradebook's score, and each file as the stored copy. The copies come from the
 * Classroom reading, so this is the work as Classroom has it.
 */
export function SubmittedWork({ work, gradebook, timezone }: { work: Submission; gradebook?: Gradebook | null; timezone: string }) {
  const at = (iso: string, time = true) => new Date(iso).toLocaleString("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } as const : {}) });
  const score = scoreLabel(gradebook?.score);
  return (
    <div id="submitted" className="scroll-mt-4 space-y-2">
      <H2>{work.handedIn ? "Submitted work" : "Work in progress"}</H2>
      <p>
        {work.status && <Badge tone={statusTone(work.status)}>{work.status}</Badge>}
        {work.turnedInAt && <> Turned in {at(work.turnedInAt)}</>}
        {work.grade && <> · Classroom grade {work.grade}</>}
      </p>
      {score && (
        <p>
          Gradebook · {score}
          {scoreKind(gradebook?.score) === "missing" && work.handedIn && <span className="text-stone-600"> · Classroom shows it handed in, so it is done here and counts as no credit.</span>}
        </p>
      )}
      {work.files.length > 0 && (
        <ul className="space-y-1.5">
          {work.files.map((f) => (
            <li key={f.file.url}>
              <a href={f.href} target="_blank" rel="noreferrer" className={link}>{f.file.title}</a>
              {f.file.kind && <span className="text-stone-500"> · {f.file.kind}</span>}
              {f.stored
                ? <span className="text-stone-600"> · copy{f.copiedAt && ` from ${at(f.copiedAt, false)}`}{f.stale && ", changed since: a newer copy arrives at the next Classroom check"} · <a href={f.file.url} target="_blank" rel="noreferrer" className="underline">in Drive</a></span>
                : <span className="text-stone-600"> · no copy stored yet, opens in Google</span>}
            </li>
          ))}
        </ul>
      )}
      {work.answer && <blockquote className="whitespace-pre-line border-l-2 border-stone-300 pl-3 text-stone-800">{work.answer}</blockquote>}
      {work.nothing && (
        <p className="text-stone-600">
          {work.nothing.form
            ? <>Answered in a Google Form. Google keeps the answers inside the form, so there is no copy here. <a href={work.nothing.form.url} target="_blank" rel="noreferrer" className={link}>Open the form</a> signed in as the student.</>
            : "Nothing was attached in Classroom."}
        </p>
      )}
    </div>
  );
}

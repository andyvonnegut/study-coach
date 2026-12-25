import { Badge } from "@/components/ui";
import { LEVEL_LABEL, type WorkFeedbackRow } from "@/lib/coach/schema";

const TONE = { at_level: "green", close: "amber", not_yet: "red" } as const;

/** Feedback on one piece of the student's own work: what stands, what to improve and why. Never wording to copy. */
export function WorkFeedback({ fb, open, timezone = "America/New_York" }: { fb: WorkFeedbackRow; open?: boolean; timezone?: string }) {
  const f = fb.feedback;
  const when = new Date(fb.created_at).toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric" });
  return (
    <details className="mt-1.5 rounded-lg border border-indigo-100 bg-indigo-50/60 px-3 py-2 text-sm" open={open}>
      <summary className="cursor-pointer font-medium text-indigo-950">
        Feedback before it&apos;s graded {fb.level && <Badge tone={TONE[fb.level]}>{LEVEL_LABEL[fb.level]}</Badge>} <span className="font-normal text-stone-500">· {when}{fb.state === "partial" ? " · not finished" : ""}</span>
      </summary>
      <div className="mt-2 space-y-2 text-stone-800">
        {f.summary && <p>{f.summary}</p>}
        {f.strengths.length > 0 && (
          <div>
            <p className="font-medium">What works</p>
            <ul className="list-disc pl-5">{f.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </div>
        )}
        {f.improve.length > 0 && (
          <div>
            <p className="font-medium">To improve</p>
            <ul className="list-disc space-y-1 pl-5">
              {f.improve.map((p, i) => (
                <li key={i}>{p.where && <span className="font-medium">{p.where}: </span>}{p.what}{p.why && <span className="text-stone-600"> {p.why}</span>}</li>
              ))}
            </ul>
          </div>
        )}
        {f.unanswered.length > 0 && <p><span className="font-medium">Not answered yet:</span> {f.unanswered.join(", ")}</p>}
        <p className="text-xs text-stone-500">
          Written by Study Coach{fb.grade_level ? ` against grade ${fb.grade_level} work` : ""}{fb.files.length ? `, from ${fb.files.map((x) => x.title).join(", ")}` : ""}. It says what to improve; the words are yours to find. The teacher&apos;s grade may differ.
        </p>
      </div>
    </details>
  );
}

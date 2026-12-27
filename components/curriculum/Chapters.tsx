import Link from "next/link";
import type { ReactNode } from "react";
import { Attachments } from "@/components/classwork/Items";
import { WorkFeedback } from "@/components/coach/Feedback";
import { Badge } from "@/components/ui";
import { CATEGORY_LABEL } from "@/lib/classroom/category";
import { newLabel, statusTone } from "@/lib/classroom/view";
import type { WorkFeedbackRow } from "@/lib/coach/schema";
import { ACTIVITY_LABEL, dayLabel, spanLabel, type Chapter, type Entry } from "@/lib/curriculum/view";
import type { ClassworkChangeKind, ClassworkFileRow, ClassworkRow } from "@/lib/types";

export type CurriculumOptions = {
  today: string;
  files: ClassworkFileRow[];
  /** Where stored copies open. */
  fileBase: string;
  /** What is new to the parent, by post id. */
  fresh: Map<string, ClassworkChangeKind[]>;
  /** The Homework entry of a post that has to be handed in, by post id. Everything about handing it in is shown there. */
  homework: Map<string, string>;
  /** The practice set made from a lesson, by post id. */
  practice?: Map<string, { href: string; label: string }>;
  /** Feedback on work handed in on a post that is not homework, by post id. */
  feedback?: Map<string, WorkFeedbackRow>;
  /** Extra controls inside a post's details (the category picker). */
  control?: (row: ClassworkRow) => ReactNode;
};

const short = (day: string, today: string) => dayLabel(day, today).replace(/^\w+, /, "");

/** One post: its section as a link to Classroom, what the class did, and what the teacher provided. */
export function CurriculumEntry({ entry, today, files, fileBase, fresh, homework, practice, feedback, control }: { entry: Entry<ClassworkRow> } & CurriculumOptions) {
  const { row, note, section, summary } = entry;
  const copies = files.filter((f) => f.classwork_id === row.id);
  const isNew = fresh.get(row.id);
  const removed = Boolean(row.removed_at);
  const stream = row.kind === "announcement";
  const assignmentId = homework.get(row.id);
  // Work to hand in is called what Homework calls it, whatever the lesson around it was.
  const kind = assignmentId ? CATEGORY_LABEL[row.category === "assessment" ? "assessment" : "assignment"] : note ? ACTIVITY_LABEL[note.activity] : stream ? "Announcement" : CATEGORY_LABEL[row.category];
  const said = row.description.replace(/\s+/g, " ").trim();
  // The teacher's own words, when the note replaced them above.
  const original = note && said && said !== row.title.replace(/\s+/g, " ").trim() ? row.description : "";
  const set = practice?.get(row.id);
  // Hand-ins on a post that is not homework have nowhere else to be seen.
  const loose = !assignmentId && row.submitted.length > 0;
  const fb = loose ? feedback?.get(row.id) : undefined;
  const title = `font-medium ${removed ? "line-through decoration-stone-400" : ""}`;
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-64">
          {row.source_url
            ? <a href={row.source_url} target="_blank" rel="noreferrer" className={`${title} text-indigo-700 underline`}>{section}</a>
            : <span className={title}>{section}</span>}
          {isNew && <> <Badge tone="indigo">{newLabel(isNew)}</Badge></>}
          {removed && <> <Badge>removed in Classroom</Badge></>}
        </p>
        <p className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Badge tone={kind === CATEGORY_LABEL.assessment ? "amber" : "gray"}>{kind}</Badge>
          {stream && note && <Badge>Stream</Badge>}
        </p>
      </div>
      {summary && <p className={`mt-0.5 text-sm text-stone-700 ${note ? "" : "line-clamp-3 whitespace-pre-line"}`}>{summary}</p>}
      {(row.due_date || assignmentId) && (
        <p className="mt-0.5 text-xs text-stone-500">
          {row.due_date && <>due {short(row.due_date, today)}</>}
          {row.due_date && assignmentId && " · "}
          {assignmentId && <Link href={`/parent/homework/${assignmentId}`} className="text-indigo-700 underline">In Homework</Link>}
        </p>
      )}
      <Attachments list={row.materials} copies={copies} fileBase={fileBase} thumbs />
      {(original || note || set || loose || control) && (
        <details className="mt-1 text-xs text-stone-500">
          <summary className="cursor-pointer">Teacher&apos;s post</summary>
          <div className="mt-1 space-y-1">
            {note && <p className="text-stone-600">{row.title}</p>}
            {original && <p className="whitespace-pre-line text-sm text-stone-600">{original}</p>}
            {set && <p className="text-stone-600">Practice set: <a href={set.href} className="text-indigo-700 underline">{set.label}</a></p>}
            {loose && (
              <div>
                {row.classroom_status && <Badge tone={statusTone(row.classroom_status)}>{row.classroom_status}</Badge>}
                <Attachments list={row.submitted} copies={copies} fileBase={fileBase} mine />
                {fb && <WorkFeedback fb={fb} />}
              </div>
            )}
            {control?.(row)}
          </div>
        </details>
      )}
    </li>
  );
}

/** A class's chapters, each with its days and posts. */
export function Chapters({ chapters, ...options }: { chapters: Chapter<ClassworkRow>[] } & CurriculumOptions) {
  return (
    <div className="space-y-3">
      {chapters.map((c) => {
        const news = c.days.reduce((n, d) => n + d.entries.filter((e) => options.fresh.has(e.row.id)).length, 0);
        return (
          <details key={c.title ?? ""} open={c.title !== null || news > 0 || chapters.length === 1} className="border-t border-stone-200 pt-2 first:border-t-0 first:pt-0">
            <summary className="cursor-pointer">
              <span className="font-semibold text-stone-900">{c.title ?? "Class notices"}</span>{" "}
              <span className="text-sm text-stone-500">· {spanLabel(c, options.today)} · {c.posts} {c.posts === 1 ? "post" : "posts"}</span>
              {news > 0 && <> <Badge tone="indigo">{news} new</Badge></>}
            </summary>
            <div className="mt-2 space-y-3 pl-1">
              {c.days.map((d) => (
                <section key={d.day}>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{dayLabel(d.day, options.today)}</h3>
                  <ul className="divide-y divide-stone-100">
                    {d.entries.map((e) => <CurriculumEntry key={e.row.id} entry={e} {...options} />)}
                  </ul>
                </section>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}

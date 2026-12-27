import { WorkFeedback } from "@/components/coach/Feedback";
import type { WorkFeedbackRow } from "@/lib/coach/schema";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui";
import { CATEGORY_LABEL } from "@/lib/classroom/category";
import { attachmentHref, newLabel, statusTone, type TopicGroup } from "@/lib/classroom/view";
import { prettyDate } from "@/lib/dates";
import type { ClassworkChangeKind, ClassworkFile, ClassworkFileRow, ClassworkRow } from "@/lib/types";

const short = (d: string) => prettyDate(d).replace(/^\w+, /, "");

/** An item's attachments: the stored copy when there is one, the original link otherwise. */
export function Attachments({ list, copies, fileBase, mine, thumbs }: { list: ClassworkFile[]; copies: ClassworkFileRow[]; fileBase: string; mine?: boolean; thumbs?: boolean }) {
  if (!list.length) return null;
  const opened = list.map((f) => ({ f, ...attachmentHref(f, copies, fileBase), type: copies.find((c) => c.url === f.url)?.content_type ?? "" }));
  const photos = thumbs ? opened.filter((o) => o.stored && o.type.startsWith("image/")) : [];
  const rest = opened.filter((o) => !photos.includes(o));
  return (
    <div className="mt-1">
      {photos.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {photos.map((o) => (
            <li key={o.f.url}>
              <a href={o.href} target="_blank" rel="noreferrer" title={o.f.title}>
                {/* a stored copy behind a short-lived signed link: next/image cannot fetch it */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={o.href} alt={o.f.title} loading="lazy" className="h-20 w-28 rounded-md border border-stone-200 object-cover" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {rest.length > 0 && (
        <ul className="space-y-0.5 text-xs text-stone-600">
          {rest.map((o) => (
            <li key={o.f.url}>
              {mine && <span className="text-stone-500">Student file: </span>}
              <a href={o.href} target="_blank" rel="noreferrer" className="text-indigo-700 underline">{o.f.title}</a>
              {o.f.kind && <span className="text-stone-400"> · {o.f.kind}</span>}
              {o.stored && <span className="text-stone-400"> · <a href={o.f.url} target="_blank" rel="noreferrer" className="underline">in Drive</a></span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export type ItemOptions = {
  files: ClassworkFileRow[];
  /** Where stored copies open: the parent's or the student's file route. */
  fileBase: string;
  /** What is new to the person looking, by item id. */
  fresh?: Map<string, ClassworkChangeKind[]>;
  /** Shown before the title, e.g. the class name on a page that mixes classes. */
  lead?: (row: ClassworkRow) => ReactNode;
  /** Extra controls under an item (the parent's category picker). */
  control?: (row: ClassworkRow) => ReactNode;
  /** Leave out status, grade and what was handed in (the student's Lessons page). */
  plain?: boolean;
  /** The newest feedback on the student's own work, by item id. */
  feedback?: Map<string, WorkFeedbackRow>;
  /** How far along the worksheet is, when it is being done in the app, by item id. */
  progress?: Map<string, { answered: number; total: number; checks: number }>;
  /** The practice set made from a lesson, by item id (the parent's pages). */
  practice?: Map<string, { href: string; label: string }>;
  thumbs?: boolean;
};

export function ClassworkItem({ row, files, fileBase, fresh, lead, control, plain, thumbs, feedback, progress, practice }: { row: ClassworkRow } & ItemOptions) {
  const set = plain ? undefined : practice?.get(row.id);
  const fb = plain ? undefined : feedback?.get(row.id);
  const inApp = plain ? undefined : progress?.get(row.id);
  const copies = files.filter((f) => f.classwork_id === row.id);
  const isNew = fresh?.get(row.id);
  const removed = Boolean(row.removed_at);
  // An announcement's title is its opening words: the full text is only worth showing when there is more of it.
  const post = row.kind === "announcement";
  const body = post && row.description.replace(/\s+/g, " ").trim() === row.title ? "" : row.description;
  const when = [
    row.posted_date ? `posted ${short(row.posted_date)}` : row.edited_date ? `edited ${short(row.edited_date)}` : "",
    row.due_date ? `due ${short(row.due_date)}` : "",
    row.points ? `${row.points} points` : "",
    !plain && row.turned_in_at && /turned in|graded|returned/i.test(row.classroom_status ?? "") ? `turned in ${short(row.turned_in_at.slice(0, 10))}` : "",
  ].filter(Boolean).join(" · ");
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-64">
          {lead?.(row)}
          {row.source_url
            ? <a href={row.source_url} target="_blank" rel="noreferrer" className={`font-medium text-indigo-700 underline ${removed ? "line-through decoration-stone-400" : ""}`}>{row.title}</a>
            : <span className={`font-medium ${removed ? "line-through decoration-stone-400" : ""}`}>{row.title}</span>}
          {isNew && <> <Badge tone="indigo">{newLabel(isNew)}</Badge></>}
          {row.optional && <> <Badge>optional</Badge></>}
          {removed && <> <Badge>removed in Classroom</Badge></>}
        </p>
        <p className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Badge tone={row.category === "assessment" ? "amber" : "gray"}>{post ? "Announcement" : CATEGORY_LABEL[row.category]}</Badge>
          {!plain && row.classroom_status && <Badge tone={statusTone(row.classroom_status)}>{row.classroom_status}</Badge>}
          {!plain && row.grade && <span className="text-xs font-medium text-stone-700">{row.grade}</span>}
        </p>
      </div>
      {when && <p className="text-xs text-stone-500">{when}</p>}
      {body && <p className={`mt-0.5 whitespace-pre-line text-sm text-stone-600 ${post ? "line-clamp-6" : "line-clamp-3"}`} title={body}>{body}</p>}
      <Attachments list={row.materials} copies={copies} fileBase={fileBase} thumbs={thumbs} />
      {!plain && <Attachments list={row.submitted} copies={copies} fileBase={fileBase} mine />}
      {inApp && <p className="mt-1 text-xs text-stone-600">Can be done in Study Coach: {inApp.answered} of {inApp.total} answered{inApp.checks ? `, ${inApp.checks} ${inApp.checks === 1 ? "check" : "checks"} of single answers` : ""}.</p>}
      {set && <p className="mt-1 text-xs text-stone-600">Practice set: <a href={set.href} className="text-indigo-700 underline">{set.label}</a></p>}
      {fb && <WorkFeedback fb={fb} />}
      {control?.(row)}
    </li>
  );
}

/** Items under their units; a unit with something new in it starts open. */
export function TopicList({ groups, openFirst, unitAction, ...options }: { groups: TopicGroup<ClassworkRow>[]; openFirst?: boolean; /** Shown at the top of an opened unit. */ unitAction?: (group: TopicGroup<ClassworkRow>) => ReactNode } & ItemOptions) {
  return (
    <div className="space-y-1">
      {groups.map((g, i) => {
        const news = g.items.filter((r) => options.fresh?.has(r.id)).length;
        return (
          <details key={g.topic ?? ""} open={(openFirst && i === 0) || news > 0}>
            <summary className="cursor-pointer py-1 text-sm font-medium">
              {g.topic ?? "No unit"} <span className="font-normal text-stone-500">· {g.items.length}</span>
              {news > 0 && <> <Badge tone="indigo">{news} new</Badge></>}
            </summary>
            {unitAction?.(g)}
            <ul className="divide-y divide-stone-100 pl-1">{g.items.map((r) => <ClassworkItem key={r.id} row={r} {...options} />)}</ul>
          </details>
        );
      })}
    </div>
  );
}

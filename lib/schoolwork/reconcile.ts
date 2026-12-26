import { randomUUID } from "node:crypto";
import { z } from "zod";
import { normTitle } from "@/lib/ingest/dedupe";
import { callStructured } from "@/lib/llm";
import { DATA_ONLY_RULE } from "@/lib/prompts/shared";
import type { AssignmentRow, ClassworkRow } from "@/lib/types";
import {
  compareDates,
  isTask,
  resolveDate,
  stamp,
  version,
  type Doc,
  type Extraction,
  type Finding,
  type Item,
  type Source,
} from "./model";

export type Entry = { post: ClassworkRow; extraction: Extraction; position: number; f: Finding };
type Candidate = { id: string; title: string; date: string | null; kind: string; detail: string; formal: string | null };
export type Change = Item & { reason: string; quiet: boolean; expected?: string; absorb?: string; earlier?: Doc };
export function emptyChanges() {
  return {
    items: [] as Change[],
    sources: [] as Source[],
    links: [] as { item_id: string; related_id: string }[],
    done: [] as string[],
  };
}
export type Changes = ReturnType<typeof emptyChanges>;
const distinct = (a: string[], b: string[]) => [...new Set([...a, ...b])].slice(0, 60);
const key = (title: string) => normTitle(title);
const judgment = z.object({
  matches: z.array(
    z.object({
      candidate: z.number().int(),
      verdict: z.enum(["same", "different", "uncertain"]),
      record: z.number().int().nullable(),
    }),
  ),
});
export async function judge(entries: Entry[], records: Candidate[], prior = new Map<string, Source[]>()) {
  const decisions = new Map<number, number | "uncertain">();
  const pending = entries.flatMap(({ f, post }, i) => {
    const date = resolveDate(f, post.posted_date);
    const known = new Set(
      (prior.get(post.id) ?? [])
        .filter(
          (s) => s.evidence.kind === f.kind && (key(s.evidence.title) === key(f.title) || s.evidence.evidence === f.evidence),
        )
        .map((s) => s.item_id),
    );
    const found = records.findIndex((r) => known.has(r.id));
    if (known.size === 1 && found >= 0) {
      decisions.set(i, found);
      return [];
    }
    const exact = records.filter((r) => key(r.title) === key(f.title) && r.date === date && r.kind === f.kind);
    if (
      exact.length === 1 &&
      date &&
      f.kind !== "update" &&
      !(f.primary && exact[0].formal === post.id && records.some((r) => !r.formal && isTask(f.kind)))
    ) {
      decisions.set(i, records.indexOf(exact[0]));
      return [];
    }
    return [
      {
        candidate: i + 1,
        exclude: f.primary ? records.findIndex((r) => r.formal === post.id) + 1 : 0,
        title: f.title,
        date,
        kind: f.kind,
        detail: f.evidence,
        posted: post.posted_date,
      },
    ];
  });
  if (!pending.length || (!records.length && entries.length === 1)) return decisions;
  const out = await callStructured({
    purpose: "schoolwork-match",
    tier: "light",
    promptVersion: version,
    effort: "low",
    maxTokens: 6000,
    system: [
      {
        type: "text",
        text: `${DATA_ONLY_RULE} Reconcile one class. Return one match per candidate. Positive record numbers mean existing records, negative mean earlier candidate numbers. Same only for the same actual deliverable, including a reminder, reschedule or cancellation referring to it. Repeated weekly work, different dates without an explicit change, different chapters or parts, a study guide and its test are different. Prefer an existing record. For a candidate with an exclude number, ignore that record (it is the post itself) and find a prior informal version, if any. Use uncertain if multiple plausible records or unclear. For a genuinely new item use different and null.`,
      },
    ],
    content:
      "<import>" +
      JSON.stringify({
        records: records.map(({ title, date, kind, detail }, i) => ({ record: i + 1, title, date, kind, detail })),
        pending,
      }) +
      "</import>",
    schema: judgment,
  });
  for (const p of pending) {
    const m = out.matches.find((x) => x.candidate === p.candidate);
    if (m?.verdict === "different") continue;
    const r = m?.record;
    decisions.set(
      p.candidate - 1,
      m?.verdict === "same" && r && ((r > 0 && r <= records.length) || (r < 0 && -r < p.candidate))
        ? r > 0
          ? r - 1
          : r
        : "uncertain",
    );
  }
  return decisions;
}

export function catalog(items: Item[], assignments: AssignmentRow[]): Candidate[] {
  const used = new Set(items.map((i) => i.assignment_id));
  return [
    ...items
      .filter((i) => i.state !== "merged" && i.state !== "review")
      .map((i) => ({
        id: i.id,
        title: i.doc.title,
        date: i.doc.date,
        kind: i.doc.kind,
        detail: i.doc.description.slice(0, 120),
        formal: i.doc.formal,
      })),
    ...assignments
      .filter((a) => !used.has(a.id) && a.schoolwork?.state !== "merged")
      .map((a) => ({
        id: a.id,
        title: a.title,
        date: a.due_date,
        kind: ["quiz", "test"].includes(a.type) ? "assessment" : "assignment",
        detail: a.description.slice(0, 120),
        formal: a.classwork_id ?? null,
      })),
  ];
}

export function reconcile(
  entries: Entry[],
  items: Item[],
  assignments: AssignmentRow[],
  posts: ClassworkRow[],
  records: Candidate[],
  matches: Map<number, number | "uncertain">,
) {
  const changes = emptyChanges();
  const all = new Map(items.map((i) => [i.id, i]));
  const resolved = new Map<number, string>();
  const byAssignment = (aid: string) => [...all.values()].find((i) => i.assignment_id === aid);
  const primaryClaimed = new Set<string>();
  const lookup = (id: string) => all.get(id) ?? byAssignment(id);
  const assignment = (id?: string | null) => assignments.find((a) => a.id === id);
  for (const [index, { f: raw, post, extraction, position }] of entries.entries()) {
    const f = {
      ...raw,
      title: raw.title.trim().slice(0, 300),
      date: resolveDate(raw, post.posted_date),
      time: raw.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time) ? raw.time : null,
    };
    const update = f.kind === "update" || ["reschedule", "cancel", "reinstate"].includes(f.intent);
    const primary =
      (f.primary || key(post.title) === key(f.title)) &&
      !primaryClaimed.has(extraction.id) &&
      (isTask(f.kind) || f.kind === "optional");
    const formal = primary ? assignments.find((a) => a.classwork_id === post.id && a.schoolwork?.state !== "merged") : undefined;
    if (primary) primaryClaimed.add(extraction.id);
    const verdict = matches.get(index);
    const ref = typeof verdict === "number" ? (verdict < 0 ? resolved.get(-verdict - 1) : records[verdict]?.id) : undefined;
    let target = ref ? lookup(ref) : undefined;
    let a = assignment(target?.assignment_id ?? ref);
    if (formal) {
      if ((a?.classwork_id && a.id !== formal.id) || (target?.doc.formal && target.doc.formal !== post.id)) target = undefined;
      target = byAssignment(formal.id) ?? target;
      a = formal;
    }
    const local = [...all.values()].filter(
      (i) =>
        i.state !== "merged" && key(i.doc.title) === key(f.title) && (update || (i.doc.kind === f.kind && i.doc.date === f.date)),
    );
    if (
      !target &&
      !a &&
      local.length === 1 &&
      verdict !== "uncertain" &&
      (update || !!f.date || local[0].doc.posted === post.posted_date)
    ) {
      target = local[0];
      a = assignment(target.assignment_id);
    }
    // A later formal post may be identified by its title or by its original link.
    // Never let an unrelated material or a reminder retract a submission obligation.
    if (!formal && !update && ((a && !isTask(f.kind)) || (target && isTask(target.doc.kind) !== isTask(f.kind)))) {
      a = undefined;
      target = undefined;
    }
    const base = target?.doc;
    const origin = a?.classwork_id ? posts.find((p) => p.id === a.classwork_id) : null;
    const official = origin?.due_date ?? a?.due_date ?? null;
    const oldStamp = base?.stamp ?? (origin ? stamp(origin) : (a?.posted_date ?? ""));
    const when = stamp(post);
    const order = compareDates(when, oldStamp);
    const prevDate = base ? base.date : official;
    const conflict = !!(f.date && prevDate && f.date !== prevDate);
    let issue = "";
    if (!f.clear || !f.evidence.trim() || !f.title || ((raw.date || raw.date_phrase) && !f.date))
      issue = "Check the teacher’s wording or date";
    else if (verdict === "uncertain" && !formal) issue = "Possible duplicate";
    else if (
      update &&
      ((!a && !target) || (f.intent === "reschedule" && !f.date) || !["cancel", "reschedule", "reinstate"].includes(f.intent))
    )
      issue = "Check which work changed";
    else if ((update || conflict) && order === 0 && !(formal && f.date === official && !base?.override))
      issue = "Conflicting instructions with unclear order";
    else if (conflict && !update && !formal && order > 0 && f.intent !== "set") issue = "Check the changed date";
    else if (target && target.state === "review") issue = "Check the proposed match";
    if (target?.locked || target?.state === "dismissed") issue = "";
    const stale = (update || conflict) && order < 0;
    const ignore = !!(
      target?.locked ||
      target?.state === "dismissed" ||
      (stale && target && (!formal || target.assignment_id === formal.id))
    );
    const id = issue ? randomUUID() : (target?.id ?? randomUUID());
    const linked = issue ? null : (a?.id ?? target?.assignment_id ?? null);
    const newerOfficial = !!(formal && base && compareDates(stamp(post), base.stamp) > 0 && official !== base.date);
    const explicitChange = (update || (conflict && f.intent === "set" && !formal)) && !stale;
    const override = !issue && !a?.parent_edited && (explicitChange || (!!base?.override && !newerOfficial));
    const kind = issue
      ? f.kind
      : update || stale
        ? (base?.kind ?? (a?.type === "test" || a?.type === "quiz" ? "assessment" : "assignment"))
        : f.kind;
    const date = issue
      ? f.date
      : a?.parent_edited
        ? a.due_date
        : override
          ? explicitChange
            ? (f.date ?? prevDate)
            : prevDate
          : (origin?.due_date ?? (stale ? prevDate : (f.date ?? prevDate)));
    const ownPost = !issue && isTask(kind) && !["announcement", "material"].includes(post.kind) && !update && primary
      && ![...all.values()].some(other=>other.id!==id && other.doc.formal===post.id);
    const doc: Doc = {
      ...f,
      kind,
      date,
      override,
      posted: base?.posted ?? post.posted_date,
      formal: issue ? null : (a?.classwork_id ?? base?.formal ?? (ownPost ? post.id : null)),
      stamp: issue
        ? when
        : order > 0 && (update || (conflict && override) || !oldStamp || newerOfficial || (!prevDate && f.date))
          ? when
          : oldStamp || when,
      title: issue ? f.title : (a?.title ?? base?.title ?? f.title),
      description: issue ? f.description : base?.description || a?.description || f.description,
      time: date === origin?.due_date ? (origin?.due_time ?? f.time) : date === prevDate ? (base?.time ?? f.time) : f.time,
      type: issue
        ? f.type
        : kind === "assessment"
          ? f.type === "quiz" || base?.type === "quiz"
            ? "quiz"
            : "test"
          : (a?.type ?? base?.type ?? f.type),
      mode: !issue && base && (update || f.mode === "unknown") ? base.mode : f.mode,
      requirements: distinct(issue ? [] : (base?.requirements ?? []), f.requirements),
      topics: distinct(issue ? [] : (base?.topics ?? []), f.topics),
      related: distinct(issue ? [] : (base?.related ?? []), f.related),
      ...(issue ? { issue, target: target?.id ?? a?.id } : {}),
    };
    const state = issue
      ? "review"
      : (!stale && f.intent === "cancel") || (target?.state === "cancelled" && f.intent !== "reinstate")
        ? "cancelled"
        : "active";
    const item: Change = {
      id,
      class_id: post.class_id,
      doc,
      state,
      locked: false,
      assignment_id: linked ?? (!issue && isTask(kind) ? randomUUID() : null),
      expected: issue ? undefined : a?.updated_at,
      reason: issue || f.intent,
      quiet: extraction.historical,
    };
    if (formal && target?.assignment_id && target.assignment_id !== formal.id && !issue && assignment(target.assignment_id))
      item.absorb = target.assignment_id;
    if (!ignore || issue) {
      const previous = changes.items.find((x) => x.id === id);
      if (previous) {
        const earlier = previous.earlier ?? (previous.doc.date !== item.doc.date ? previous.doc : undefined);
        Object.assign(previous, item, { quiet: previous.quiet && item.quiet, earlier });
      } else changes.items.push(item);
      all.set(id, item);
    }
    resolved.set(index, id);
    changes.sources.push({ item_id: id, extraction_id: extraction.id, position, evidence: raw });
  }
  for (const i of all.values())
    if (i.state === "active")
      for (const title of i.doc.related) {
        const found = [...all.values()].filter((j) => j.id !== i.id && j.state === "active" && key(j.doc.title) === key(title));
        if (found.length === 1) {
          const [item_id, related_id] = [i.id, found[0].id].sort();
          changes.links.push({ item_id, related_id });
        }
      }
  return changes;
}

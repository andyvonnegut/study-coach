import { randomUUID } from "node:crypto";
import { db, must } from "@/lib/supabase/admin";
import { attachmentBlocks, isReadable, type ReviewFile } from "@/lib/classroom/review";
import { fileKeyOf } from "@/lib/ingest/classwork";
import { sha256 } from "@/lib/ingest/hash";
import { addDays } from "@/lib/dates";
import { isOpen } from "@/lib/homework";
import { callStructured } from "@/lib/llm";
import type { AssignmentRow, ClassworkFileRow, ClassworkRow } from "@/lib/types";
import type { StepContext, StepResult } from "@/lib/pipeline/types";
import { batchSchema, instructions, version, type Extraction, type Finding, type Item, type Source } from "./model";
import { catalog, judge, reconcile, type Changes } from "./reconcile";

type Input = { post: ClassworkRow; file?: ClassworkFileRow };
type Job = Input & { fingerprint: string; historical: boolean; cache?: Extraction };
export function fingerprint({ post: p, file }: Input) {
  return sha256(
    JSON.stringify([
      version,
      p.id,
      file
        ? [file.id, file.fetched_at]
        : [
            p.kind,
            p.title,
            p.topic,
            p.description.replace(/\s+/g, " ").trim(),
            p.posted_date,
            p.due_date,
            p.due_time,
            p.materials.map((m) => [fileKeyOf(m.url), m.title]),
          ],
    ]),
  );
}
export function eligible(p: ClassworkRow, open: Set<string>, today: string) {
  return !p.removed_at && (open.has(p.id) || (p.edited_date || p.posted_date || p.first_seen) >= addDays(today, -30));
}
const teacherFile = (p: ClassworkRow, f: ClassworkFileRow) =>
  isReadable(f) &&
  p.materials.some((m) => fileKeyOf(m.url) === fileKeyOf(f.url)) &&
  !p.submitted.some((m) => fileKeyOf(m.url) === fileKeyOf(f.url));
export async function loadCourse(id: string, today: string) {
  const cls = must(await db().from("classes").select("schoolwork_revision").eq("id", id).single()) as {
    schoolwork_revision: number;
  };
  const [posts, assignments, items] = await Promise.all([
    db().from("classwork").select("*").eq("class_id", id).is("removed_at", null),
    db().from("assignments").select("*").eq("class_id", id),
    db().from("schoolwork_items").select("*").eq("class_id", id),
  ]);
  const work = must(assignments) as AssignmentRow[];
  const open = new Set(work.flatMap((a) => (a.classwork_id && isOpen(a, today) ? [a.classwork_id] : [])));
  const rows = must(posts) as ClassworkRow[];
  const recent = rows.filter((p) => eligible(p, open, today));
  const jobs: Job[] = [];
  const priorSources = new Map<string, Source[]>();
  for (let i = 0; i < recent.length; i += 100) {
    const part = recent.slice(i, i + 100);
    const ids = part.map((p) => p.id);
    const files = must(await db().from("classwork_files").select("*").in("classwork_id", ids)) as ClassworkFileRow[];
    const cache = must(await db().from("schoolwork_extractions").select("*").in("classwork_id", ids)) as Extraction[];
    const previous = cache.filter((c) => c.applied_at);
    if (previous.length) {
      const sources = must(
        await db()
          .from("schoolwork_sources")
          .select("*")
          .in(
            "extraction_id",
            previous.map((c) => c.id),
          ),
      ) as Source[];
      for (const source of sources) {
        const cached = previous.find((c) => c.id === source.extraction_id)!;
        priorSources.set(cached.classwork_id, [...(priorSources.get(cached.classwork_id) ?? []), source]);
      }
    }
    for (const post of part) {
      const inputs: Input[] = [
        { post },
        ...files.filter((f) => f.classwork_id === post.id && teacherFile(post, f)).map((file) => ({ post, file })),
      ];
      for (const input of inputs) {
        const hash = fingerprint(input);
        const prior = cache.find((c) => c.fingerprint === hash);
        if (prior?.applied_at) continue;
        const historical = prior?.historical ?? (!cache.some((c) => c.classwork_id === post.id) && post.first_seen < today);
        jobs.push({ ...input, fingerprint: hash, historical, cache: prior });
      }
    }
  }
  return {
    id,
    priorSources,
    revision: cls.schoolwork_revision,
    items: must(items) as Item[],
    assignments: work,
    posts: rows,
    jobs,
  };
}
export type Course = Awaited<ReturnType<typeof loadCourse>>;
export async function commit(course: Pick<Course, "id" | "revision">, changes: Changes, today: string) {
  must(
    await db().rpc("apply_schoolwork", { course: course.id, revision: course.revision, changes, day_key: today }),
    "save schoolwork",
  );
}
function claimData(j: Job) {
  return {
    classwork_id: j.post.id,
    file_id: j.file?.id ?? null,
    fingerprint: j.fingerprint,
    prompt_version: version,
    historical: j.historical,
  };
}
async function save(token: string, row: Extraction, items: Finding[]) {
  return must(
    await db()
      .from("schoolwork_extractions")
      .update({ claim: null, result: items })
      .eq("id", row.id)
      .eq("claim", token)
      .select("*")
      .single(),
    "store extraction",
  ) as Extraction;
}
type Batch = import("zod").infer<typeof batchSchema>;
function resultFor(out: Batch, n: number) {
  const hit = out.sources.filter((s) => s.number === n);
  if (hit.length !== 1) throw new Error("Incomplete schoolwork response");
  return hit[0].items;
}
// Reuse the author model's file read, even if it made no changes to the class notes.
export async function rememberFiles(files: ReviewFile[], out: Batch, today: string) {
  for (const [i, { item, file }] of files.entries()) {
    const post = item as ClassworkRow;
    if (!post.materials || !teacherFile(post, file)) continue;
    const job = { post, file, fingerprint: fingerprint({ post, file }), historical: post.first_seen < today };
    const token = randomUUID();
    if (out.sources.filter((s) => s.number === i + 1).length !== 1) continue;
    const items = resultFor(out, i + 1);
    const [row] = must(await db().rpc("claim_schoolwork", { batch: [claimData(job)], token })) as Extraction[];
    if (row) await save(token, row, items);
  }
}
async function extract(jobs: Job[], backfill: boolean) {
  const token = randomUUID();
  const batch = jobs.map((j) => ({ ...claimData(j), historical: backfill || j.historical }));
  const rows = must(await db().rpc("claim_schoolwork", { batch, token }), "claim extraction") as Extraction[];
  const claimed = rows.map((row) => jobs.find((j) => j.fingerprint === row.fingerprint)!);
  if (!claimed.length) return;
  try {
    const files = claimed.flatMap(({ file, post }) => (file ? [{ file, item: post }] : []));
    const attached = await attachmentBlocks(files);
    if (attached.unreadable.length) throw new Error("Teacher file unavailable");
    const text =
      "<import>" +
      JSON.stringify(
        claimed.map(({ post: p, file }, i) => ({
          number: i + 1,
          kind: p.kind,
          title: p.title,
          topic: p.topic,
          posted: p.posted_date,
          due: p.due_date,
          text: p.description,
          materials: p.materials.map((m) => m.title),
          file: file?.title,
        })),
      ) +
      "</import>";
    const out = await callStructured({
      purpose: "schoolwork-extract",
      tier: "light",
      promptVersion: version,
      effort: "low",
      system: [{ type: "text", text: instructions }],
      content: [...attached.blocks, { type: "text", text }],
      schema: batchSchema,
      maxTokens: 12000,
      timeoutMs: 100000,
    });
    for (const [i, row] of rows.entries()) claimed[i].cache = await save(token, row, resultFor(out, i + 1));
  } catch (e) {
    await db().from("schoolwork_extractions").update({ claim: null, failure: "Retry extraction" }).eq("claim", token);
    throw e;
  }
}
export async function processCourse(c: Course, today: string, opts: { preview?: boolean; backfill?: boolean } = {}) {
  const uncached = c.jobs.filter((j) => !j.cache?.result).sort((a, b) => (a.cache?.attempts ?? 0) - (b.cache?.attempts ?? 0));
  const first = uncached[0];
  let bytes = 0;
  const next = uncached
    .filter((j) => {
      if (!!j.file !== !!first.file) return false;
      bytes += j.file?.bytes ?? j.post.description.length;
      return bytes <= (j.file ? 20000000 : 50000);
    })
    .slice(0, first?.cache?.attempts ? 1 : first?.file ? 4 : 8);
  if (next.length && (!c.jobs.some(j=>j.cache?.result) || !first?.file)) await extract(next, !!opts.backfill);
  const ready = c.jobs
    .filter((j) => j.cache?.result)
    .sort((a, b) => (a.post.posted_date ?? "").localeCompare(b.post.posted_date ?? ""))
    .slice(0, 12);
  const entries = ready.flatMap(({ post, cache }) =>
    cache!.result!.map((f, position) => ({ f, post, extraction: cache!, position })),
  );
  const records = catalog(c.items, c.assignments);
  const matches = entries.length ? await judge(entries, records, c.priorSources) : new Map();
  const changes = reconcile(entries, c.items, c.assignments, c.posts, records, matches);
  changes.done = ready.map((j) => j.cache!.id);
  if (!opts.preview && ready.length) await commit(c, changes, today);
  return { changes, left: c.jobs.length - ready.length };
}
export async function normalizeStep(ctx: StepContext): Promise<StepResult> {
  const result: StepResult = { counts: { processed: 0, created: 0, matched: 0, review: 0 }, errors: [], more: false };
  const classes = must(await db().from("classes").select("id").eq("active", true)) as { id: string }[];
  for (const cls of classes) {
    if (ctx.outOfTime()) {
      result.more = true;
      break;
    }
    try {
      const c = await loadCourse(cls.id, ctx.today);
      if (!c.jobs.length) continue;
      const { changes, left } = await processCourse(c, ctx.today);
      result.counts.processed += changes.done.length;
      result.counts.review += changes.items.filter((i) => i.state === "review").length;
      const created = changes.items.filter((i) => !c.items.some((old) => old.id === i.id) && !i.expected).length;
      result.counts.created += created;
      result.counts.matched += changes.sources.length - created;
      result.more ||= left > 0;
    } catch (e) {
      result.more = true;
      result.errors.push("Schoolwork normalization pending retry");
      if (ctx.blockIfFatal(e)) break;
    }
  }
  return result;
}

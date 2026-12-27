import { randomUUID } from "node:crypto";

/**
 * A small in-memory stand-in for the Supabase query builder, covering the
 * subset of calls the app uses. It enforces the same unique constraints as the
 * real schema so idempotency can be tested without a database.
 */

type Row = Record<string, unknown>;

const UNIQUE: Record<string, string[][]> = {
  imports: [["content_hash"]],
  assignments: [["dedupe_key"]],
  question_sets: [["plan_key"]],
  reminders_log: [["content_hash"]],
  class_context: [["class_id", "version"]],
  mastery: [["student_id", "skill_id"]],
  question_secrets: [["question_id"]],
  classwork: [["class_id", "external_id"]],
  classwork_files: [["classwork_id", "url"]],
  question_set_lessons: [["set_id", "classwork_id"]],
  question_set_parts: [["set_id", "part"]],
  lesson_outlines: [["classwork_id"]],
  curriculum_notes: [["classwork_id"]],
};

const DEFAULTS: Record<string, Row> = {
  classes: { active: true, pinned_facts: [], teacher: null, subject: null, context_checked_at: null },
  imports: { file_paths: [], status: "pending", error: null, extraction: null, processed_at: null, class_id: null, raw_text: null, raw_json: null },
  assignments: { description: "", materials: [], source_import_ids: [], parent_edited: false, type: "homework", status: "assigned", due_date: null, source_url: null },
  question_sets: { needs_parent_review: false, status: "draft", review_note: null, regenerate_note: null, assignment_id: null, review_topic: null, context_version: null, target_date: null, requested_by: null, requested_at: null, building_since: null, build: null },
  questions: { is_spare: false, flagged: false, verification_status: "pending", options: null, figure: null, draw_base: null, flag_note: null },
  question_secrets: { verifier_notes: null, figure_represents: null, option_represents: null, accepted_forms: [], common_wrong: [] },
  skills: { prerequisite_ids: [], description: "" },
  sessions: { state: "active", queue: [], done: [], progress: {}, summary: null, finished_at: null },
  job_runs: { steps: {}, status: "running", error: null, finished_at: null },
  reminders_log: { status: "sent", provider_id: null },
  settings: { sheet_csv_url: null, ics_url: null, llm_status: null },
  profiles: { timezone: "America/New_York", reminder_prefs: {}, display_name: "" },
  classwork: { kind: "assignment", topic: null, position: 0, description: "", materials: [], submitted: [], category: "assignment", category_locked: false, optional: false, points: null, removed_at: null, source_updated_at: null, classroom_status: null, grade: null, due_date: null, posted_date: null, edited_date: null, source_url: null },
  classroom_runs: { taken_at: null, courses: 0, items: 0, created: 0, updated: 0, problems: [], error: null },
};

const NO_ID = new Set(["mastery", "question_secrets", "settings", "question_set_lessons", "question_set_parts", "lesson_outlines", "curriculum_notes"]);

class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private filters: ((r: Row) => boolean)[] = [];
  private sort: { col: string; asc: boolean }[] = [];
  private max: number | null = null;
  private start = 0;
  private payload: Row | Row[] | null = null;
  private columns = "*";
  private mode: "many" | "single" | "maybe" = "many";

  constructor(private db: FakeDb, private table: string) {}

  select(cols = "*") { this.columns = cols; return this; }
  insert(p: Row | Row[]) { this.op = "insert"; this.payload = p; return this; }
  update(p: Row) { this.op = "update"; this.payload = p; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c: string, v: unknown) { this.filters.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.filters.push((r) => r[c] !== v); return this; }
  gt(c: string, v: never) { this.filters.push((r) => r[c] != null && (r[c] as never) > v); return this; }
  gte(c: string, v: never) { this.filters.push((r) => r[c] != null && (r[c] as never) >= v); return this; }
  lt(c: string, v: never) { this.filters.push((r) => r[c] != null && (r[c] as never) < v); return this; }
  lte(c: string, v: never) { this.filters.push((r) => r[c] != null && (r[c] as never) <= v); return this; }
  in(c: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[c])); return this; }
  is(c: string, v: null | boolean) { this.filters.push((r) => (r[c] ?? null) === v); return this; }
  not(c: string, op: string, v: unknown) {
    if (op !== "is") throw new Error(`fakeDb: not(${op}) unsupported`);
    this.filters.push((r) => (r[c] ?? null) !== v);
    return this;
  }
  order(col: string, o: { ascending?: boolean } = {}) { this.sort.push({ col, asc: o.ascending !== false }); return this; }
  limit(n: number) { this.max = n; return this; }
  range(from: number, to: number) { this.start = from; this.max = to - from + 1; return this; }
  single() { this.mode = "single"; return this; }
  maybeSingle() { this.mode = "maybe"; return this; }

  private project(rows: Row[]): Row[] {
    if (this.columns.trim() === "*") return rows.map((r) => structuredClone(r));
    const cols = this.columns.split(",").map((c) => c.trim());
    return rows.map((r) => structuredClone(Object.fromEntries(cols.map((c) => [c, r[c] ?? null]))));
  }

  private run(): { data: unknown; error: { message: string } | null } {
    const rows = (this.db.tables[this.table] ??= []);
    const match = (r: Row) => this.filters.every((f) => f(r));
    let out: Row[] = [];

    if (this.op === "insert") {
      const items = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map((p) => {
        const row: Row = { ...structuredClone(DEFAULTS[this.table] ?? {}), ...structuredClone(p) };
        if (!NO_ID.has(this.table) && row.id === undefined) row.id = randomUUID();
        if (row.created_at === undefined) row.created_at = this.db.now();
        if (this.table === "sessions" && row.started_at === undefined) row.started_at = this.db.now();
        if (this.table === "job_runs" && row.started_at === undefined) row.started_at = this.db.now();
        if (this.table === "assignments" && row.updated_at === undefined) row.updated_at = this.db.now();
        if (this.table === "classroom_runs" && row.received_at === undefined) row.received_at = this.db.now();
        return row;
      });
      for (const item of items) {
        for (const cols of UNIQUE[this.table] ?? []) {
          if (rows.some((r) => cols.every((c) => r[c] === item[c])))
            return { data: null, error: { message: `duplicate key value violates unique constraint on ${this.table}(${cols.join(",")})` } };
        }
        rows.push(item);
      }
      out = items;
    } else if (this.op === "update") {
      const hit = rows.filter(match);
      for (const r of hit) {
        const next = { ...r, ...structuredClone(this.payload as Row) };
        for (const cols of UNIQUE[this.table] ?? []) {
          if (rows.some((o) => o !== r && cols.every((c) => o[c] === next[c])))
            return { data: null, error: { message: `duplicate key value violates unique constraint on ${this.table}(${cols.join(",")})` } };
        }
        Object.assign(r, next);
      }
      out = hit;
    } else if (this.op === "delete") {
      out = rows.filter(match);
      this.db.tables[this.table] = rows.filter((r) => !match(r));
    } else {
      out = rows.filter(match);
      for (const s of [...this.sort].reverse()) {
        out = [...out].sort((a, b) => {
          const x = a[s.col] as never;
          const y = b[s.col] as never;
          return (x === y ? 0 : x == null ? 1 : y == null ? -1 : x < y ? -1 : 1) * (s.asc ? 1 : -1);
        });
      }
      if (this.max !== null) out = out.slice(this.start, this.start + this.max);
    }

    const data = this.project(out);
    if (this.mode === "single") {
      if (data.length !== 1) return { data: null, error: { message: `expected one row from ${this.table}, got ${data.length}` } };
      return { data: data[0], error: null };
    }
    if (this.mode === "maybe") return { data: data[0] ?? null, error: null };
    return { data, error: null };
  }

  then<A, B>(ok?: ((v: { data: unknown; error: { message: string } | null }) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    this.db.tick();
    try {
      return Promise.resolve(this.run()).then(ok, fail);
    } catch (e) {
      return Promise.reject(e).then(ok, fail);
    }
  }
}

export class FakeDb {
  tables: Record<string, Row[]> = { settings: [{ id: 1, sheet_csv_url: null, ics_url: null, llm_status: null }] };
  tick() {}
  now() { return new Date().toISOString(); }
  from(table: string) { return new Query(this, table); }
  rows<T = Row>(table: string): T[] { return (this.tables[table] ?? []) as T[]; }
  seed(table: string, rows: Row[]) {
    for (const r of rows) this.from(table).insert(r).then(() => undefined);
  }
}

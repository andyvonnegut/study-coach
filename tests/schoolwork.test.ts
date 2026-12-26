import { describe, it, expect, vi } from "vitest";
import { homeworkState } from "@/lib/homework";
import { planSets } from "@/lib/pipeline/plan";
import { catalog, judge, reconcile, type Entry } from "@/lib/schoolwork/reconcile";
import { eligible, fingerprint } from "@/lib/schoolwork/process";
import { resolveDate, type Finding, type Extraction, type Item } from "@/lib/schoolwork/model";
import type { AssignmentRow, ClassworkRow } from "@/lib/types";
import { callStructured } from "@/lib/llm";
vi.mock("@/lib/llm", () => ({ callStructured: vi.fn() }));

const task: Finding = {
  kind: "assignment",
  title: "Fractions packet",
  description: "Answer the odd questions",
  intent: "set",
  mode: "paper",
  type: "homework",
  date: "2026-12-11",
  date_phrase: "Friday",
  time: null,
  requirements: ["Show work"],
  topics: ["Fractions"],
  related: [],
  evidence: "Finish the packet Friday",
  primary: false,
  clear: true,
};
function entry(id: string, f: Partial<Finding> = {}, date = "2026-12-07"): Entry {
  const post = {
    class_id: "math",
    id,
    kind: "announcement",
    posted_date: date,
    first_seen: date,
    description: "Finish the packet Friday",
    materials: [],
    submitted: [],
    title: "For Friday",
  } as unknown as ClassworkRow;
  return { post, extraction: { id, classwork_id: id, historical: false } as Extraction, position: 0, f: { ...task, ...f } };
}
function run(entries: Entry[], items: Item[] = [], a: AssignmentRow[] = [], matches = new Map<number, number | "uncertain">()) {
  return reconcile(
    entries,
    items,
    a,
    entries.map((e) => e.post),
    catalog(items, a),
    matches,
  );
}
const formal = {
  class_id: "math",
  id: "a",
  classwork_id: "lesson",
  due_date: task.date,
  title: task.title,
  description: "",
  type: "homework",
  status: "assigned",
} as AssignmentRow;
const extension = entry(
  "extension",
  { kind: "update", date_phrase: "Monday", date: "2026-12-14", intent: "reschedule", evidence: "Extended to Monday" },
  "2026-12-09",
);
const primary = entry("lesson", { primary: true });
primary.post.kind = "assignment";
primary.post.due_date = task.date;
describe("Schoolwork sources and identity", () => {
  it("keeps three tasks on one post independent", () => {
    const batch = ["Read", "Write", "Draw"].map((title, position) => ({ ...entry("p", { title }), position }));
    const out = run(batch);
    expect(new Set(out.items.map((i) => i.assignment_id)).size).toBe(3);
    expect(out.sources).toHaveLength(3);
  });
  it("uses the source date across a year boundary and rejects impossible dates", () => {
    expect(resolveDate({ ...task, date_phrase: "tomorrow" }, "2026-12-31")).toBe("2027-01-01");
    expect(resolveDate({ ...task, date_phrase: "Feb 31", date: "2026-02-31" }, "2026-01-01")).toBeNull();
  });
  it("keeps a repeated mention and a later extension with the formal assignment", () => {
    const out = run(
      [primary, entry("reminder", { intent: "mention" }), extension],
      [],
      [formal],
      new Map([
        [1, 0],
        [2, 0],
      ]),
    );
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ assignment_id: "a", doc: { date: "2026-12-14", override: true, kind: "assignment" } });
    expect(out.sources).toHaveLength(3);
    const stale = run([primary], out.items, [formal]);
    expect(stale.items).toHaveLength(0);
    expect(stale.sources[0].item_id).toBe(out.items[0].id);
  });
  it("absorbs earlier informal work when a teacher later adds a formal assignment", () => {
    const first = run([entry("stream")]).items[0];
    const initial = { ...formal, id: first.assignment_id!, classwork_id: null };
    const next = run([primary], [first], [initial, formal], new Map([[0, 0]]));
    expect(next.items[0]).toMatchObject({ id: first.id, assignment_id: "a", absorb: initial.id });
  });
  it("keeps separate formal IDs even when the match model conflates them", () => {
    const other = { ...formal, id: "b", classwork_id: "other" };
    const out = run([primary, entry("other", { primary: true })], [], [formal, other], new Map([[1, 0]]));
    expect(out.items.map((i) => i.assignment_id)).toEqual(["a", "b"]);
  });
  it("keeps weekly work separate and sends uncertain interpretations for review", () => {
    const out = run([entry("a"), entry("b", {}, "2026-12-14"), entry("c", { clear: false })]);
    expect(out.items.map((i) => i.doc.date)).toEqual(["2026-12-11", "2026-12-18", "2026-12-11"]);
    expect(out.items[2]).toMatchObject({ state: "review", assignment_id: null });
  });
  it("makes no new obligations from optional practice, reminders or ambiguous updates", () => {
    const out = run([
      entry("a", { kind: "optional" }),
      entry("b", { kind: "reminder", title: "Calculator" }),
      entry("c", { kind: "update", title: "Unknown task", intent: "cancel" }),
    ]);
    expect(out.items.every((i) => !i.assignment_id)).toBe(true);
    expect(out.items[2].state).toBe("review");
  });
  it("links the study guide and the test, plans once and expires the in-class event", () => {
    const out = run([
      entry("a", { kind: "material", title: "Guide", related: ["Unit quiz"] }),
      entry("b", { kind: "assessment", title: "Unit quiz", mode: "in_class", type: "quiz" }),
    ]);
    expect(out.links).toHaveLength(1);
    const event = out.items[1];
    const a = {
      ...formal,
      id: event.assignment_id!,
      type: event.doc.type,
      schoolwork: { ...event.doc, id: event.id, state: event.state },
    };
    const input = {
      today: "2026-12-09",
      activeClassIds: ["math"],
      assignments: [a],
      existingKeys: new Set<string>(),
      skills: [],
    };
    const [set] = planSets(input);
    expect(set.assignment_id).toBe(a.id);
    input.existingKeys.add(set.plan_key);
    expect(planSets(input)).toHaveLength(0);
    expect(homeworkState(a, "2026-12-12")).toBe("not_needed");
    expect(homeworkState(formal, "2026-12-12")).toBe("missing");
  });
  it("cancels clear matches and keeps parent corrections", () => {
    const first = run([entry("a")]).items[0];
    const cancel = entry("b", { kind: "update", intent: "cancel" }, "2026-12-08");
    const cancelled = run([cancel], [first], [], new Map([[0, 0]])).items[0];
    expect(cancelled.state).toBe("cancelled");
    expect(
      homeworkState({ ...formal, schoolwork: { ...cancelled.doc, id: cancelled.id, state: cancelled.state } }, "2026-12-12"),
    ).toBe("not_needed");
    expect(run([cancel], [{ ...first, locked: true }], [], new Map([[0, 0]])).items).toEqual([]);
  });
  it("uses a model only for unresolved items and accepts an earlier batch reference", async () => {
    const records = catalog([], [formal]);
    const matches = await judge([entry("a")], records);
    expect(matches.get(0)).toBe(0);
    expect(callStructured).not.toHaveBeenCalled();
    vi.mocked(callStructured).mockResolvedValueOnce({
      matches: [
        { candidate: 1, record: null, verdict: "different" },
        { candidate: 2, record: -1, verdict: "same" },
      ],
    });
    const batch = [entry("a"), entry("b", { title: "Packet of fractions" })];
    expect(run(batch, [], [], await judge(batch, [])).items).toHaveLength(1);
  });
  it("ignores status, grade and scrape changes, but detects teacher edits and new file copies", () => {
    const post = entry("a").post;
    const h = fingerprint({ post });
    expect(fingerprint({ post: { ...post, grade: "B", classroom_status: "Graded", last_seen: "2026-12-14" } })).toBe(h);
    expect(fingerprint({ post: { ...post, description: "Changed" } })).not.toBe(h);
    const file = { id: "photo", fetched_at: "first" } as import("@/lib/types").ClassworkFileRow;
    expect(fingerprint({ post, file })).not.toBe(fingerprint({ post, file: { ...file, fetched_at: "second" } }));
    expect(eligible(post, new Set(), "2027-01-20")).toBe(false);
    expect(eligible(post, new Set(["a"]), "2027-01-20")).toBe(true);
  });
});

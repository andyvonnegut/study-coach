import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";
import { addDays, localDate } from "@/lib/dates";
import { changePlan } from "@/app/(student)/plan/actions";
import { readPlan } from "@/lib/student/plan";
import { studentWorkload } from "@/lib/student/workload";

const student = { id: "me", timezone: "America/New_York" };
const today = localDate(student.timezone);
let fake = new FakeDb();
vi.mock("@/lib/auth", () => ({ requirePage: async (role: string) => {
  expect(role).toBe("student");
  return student;
} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));

async function change(op: string, fields: Record<string, string>) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ op, ...fields })) form.set(k, v);
  return (await changePlan(null, form))?.ok;
}
const plan = async () => readPlan(student.id, await studentWorkload(student));
beforeEach(() => { fake = new FakeDb(); });

describe("Student planner", () => {
  it("validates, stores, edits, completes and deletes personal tasks separately from homework", async () => {
    expect(await change("add", { title: "  " })).toBe(false);
    expect(await change("add", { title: "Task", due_date: "2026-02-30" })).toBe(false);
    expect(await change("add", { title: "Pack supplies" })).toBe(true);
    const id = (await plan()).tasks[0].id!;
    expect(await change("edit", { id, title: "Pack pens", due_date: today })).toBe(true);
    expect(await change("toggle", { id, completed: "1" })).toBe(true);
    expect((await plan()).tasks[0]).toMatchObject({ title: "Pack pens", due_date: today, completed: true });
    expect(await change("delete", { id })).toBe(true);
    expect((await plan()).tasks).toHaveLength(0);
    expect(fake.rows("assignments")).toHaveLength(0);
  });
  it("never shows or changes a different student's task", async () => {
    fake.seed("student_tasks", [{ student_id: "other", title: "Private", assignment_id: null, completed: false }]);
    const id = String(fake.rows("student_tasks")[0].id);
    expect((await plan()).tasks).toHaveLength(0);
    for (const op of ["edit", "toggle", "delete"]) {
      expect(await change(op, { id, title: "New", completed: "1" })).toBe(false);
    }
    expect(fake.rows("student_tasks")[0]).toMatchObject({ title: "Private", completed: false });
  });
  it("allows changing study steps without moving a test or adding duplicates", async () => {
    const due = addDays(today, 2);
    fake.seed("assignments", [{ title: "Unit test", class_id: "math", type: "test", due_date: due }]);
    const step = (await plan()).steps[0];
    const fields = { assignment_id: step.assignment_id!, step_key: step.step_key!, due_date: addDays(today, 1) };
    expect(await change("step", { ...fields, due_date: addDays(due, 1) })).toBe(false);
    expect(await change("step", fields)).toBe(true);
    expect(await change("step", { ...fields, completed: "1" })).toBe(true);
    expect(fake.rows("student_tasks")).toHaveLength(1);
    expect((await plan()).steps.find((s) => s.step_key === step.step_key)).toMatchObject({ completed: true, due_date: fields.due_date });
    expect(fake.rows("assignments")[0].due_date).toBe(due);
    fake.rows("assignments")[0].status = "submitted";
    expect((await plan()).steps).toHaveLength(0);
    expect(await change("step", fields)).toBe(false);
  });
});

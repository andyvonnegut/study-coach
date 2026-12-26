import { render } from "@react-email/render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, must: mustImpl }));
vi.mock("@/lib/email", () => ({ sendOnce: vi.fn(async () => "no_provider") }));

import { sendDailyUpdate } from "@/lib/daily";
import { sendOnce } from "@/lib/email";
import { studentReminder } from "@/lib/student/reminder";

const profile = { id: "kid", email: "kid@example.com", role: "student", timezone: "America/New_York" };
const now = new Date("2027-01-06T02:00:00Z");
const today = "2027-01-05";
const homework = (id: string, due_date: string, extra = {}) => ({ id, dedupe_key: id, title: id, class_id: "bio", due_date, ...extra });

beforeEach(() => {
  fake = new FakeDb();
  fake.seed("classes", [{ id: "bio", name: "Biology" }]);
  vi.stubEnv("APP_URL", "https://coach.example.com/");
  vi.clearAllMocks();
});

describe("Student daily email", () => {
  it("starts with the local deadline, and includes catch-up, confirmation and one verified win", async () => {
    fake.seed("classroom_runs", [{ ok: true, received_at: now.toISOString() }]);
    fake.seed("assignments", [
      homework("Lab", today, { classwork_id: "lab", due_time: "22:30" }),
      homework("Paper", today, { student_done_at: now.toISOString() }),
      homework("Notes", today, { status: "submitted" }),
      homework("Quiz", "2027-01-06"),
    ]);
    fake.seed("classwork", [homework("Earlier", "2026-12-05", { source_url: "https://untrusted.example.com/" })]);
    fake.seed("homework_sheets", [{ id: "sheet", classwork_id: "lab", status: "ready" }]);
    const html = await render((await studentReminder(profile, now)).body);
    expect(html).toContain("1 due today · 1 to catch up · 1 to confirm");
    expect(html).toContain("Due today at 10:30 PM");
    expect(html).toContain("https://coach.example.com/homework/work/sheet#resume");
    expect(html).toContain("Catch up · Earlier · Was due");
    expect(html).toContain("/homework#task-classwork-Earlier");
    expect(html).toContain("/homework#task-Paper");
    expect(html).toContain("Quiz · Due tomorrow");
    expect(html).toContain("You handed in 1 assignment");
    expect(html).not.toMatch(/untrusted|\/parent|Notes/);
  });

  it("mentions a newly moved deadline without repeating old or superseded changes", async () => {
    fake.seed("assignments", [homework("Lab", today), homework("Paper", "2027-01-06"), homework("Test", "2027-01-07")]);
    fake.seed("homework_changes", [
      { assignment_id: "Lab", kind: "due", to_value: today, created_at: "2027-01-04T00:00:00Z" },
      { assignment_id: "Paper", kind: "due", to_value: "2027-01-09", created_at: now.toISOString() },
      { assignment_id: "Test", kind: "due", to_value: "2027-01-07", created_at: now.toISOString() },
    ]);
    const html = await render((await studentReminder(profile, now)).body);
    expect(html).toContain("Test · Deadline changed · Due Thu, Jan 7");
    expect(html.match(/Deadline changed/g)).toHaveLength(1);
  });

  it("warns before relying on incomplete updates and avoids an all-clear", async () => {
    fake.seed("classroom_runs", [{ ok: true, received_at: now.toISOString(), problems: ["One class missing"] }]);
    const html = await render((await studentReminder(profile, now)).body);
    expect(html).toContain("Check Classroom for updates.");
    expect(html).toContain("No deadlines listed for today");
    expect(html).not.toContain("Nothing due today");
  });

  it("prioritizes personal tasks without including private titles, and isolates recipients", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "kid@example.com:student,new@example.com:student,parent@example.com:parent");
    fake.seed("profiles", [profile]);
    fake.seed("student_tasks", [{ student_id: "kid", title: "Private task", due_date: today }]);
    fake.seed("assignments", [homework("Essay", "2027-01-06")]);
    const result = await sendDailyUpdate({ now });
    expect(result.errors).toEqual([]);
    const messages = vi.mocked(sendOnce).mock.calls.map(([msg]) => msg);
    expect(messages.map((m) => m.to)).toEqual(["kid@example.com", "new@example.com", "parent@example.com"]);
    const [kid, guest, parent] = await Promise.all(messages.map((m) => render(m.body)));
    expect(kid).toContain("1 due today");
    expect(kid).toContain("https://coach.example.com/#my-plan");
    expect(kid).not.toContain("Get ahead");
    expect(guest).toContain("Sign in");
    expect(guest).not.toMatch(/Essay|due today/);
    expect(parent).not.toContain("#my-plan");
    expect(kid + guest + parent).not.toContain("Private task");
  });
});

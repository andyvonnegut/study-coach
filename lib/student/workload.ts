import { notices } from "@/lib/schoolwork/view";
import { CATCH_UP_THROUGH } from "@/lib/catchup";
import { classroomFreshness, type Freshness } from "@/lib/classroom/fresh";
import { addDays, localDate, prettyDate, prettyTime } from "@/lib/dates";
import { homeworkState } from "@/lib/homework";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkRow, Profile } from "@/lib/types";

type Course = Pick<ClassRow, "id" | "name" | "active">;
type Item = Pick<ClassworkRow, "id" | "class_id" | "kind" | "title" | "due_date" | "due_time" | "classroom_status" | "source_url" | "submitted">;
type Sheet = { id: string; title: string; classwork_id: string; answered: number; total: number; documents: number };

export type StudentTask = {
  id: string;
  title: string;
  assignment: AssignmentRow | null;
  classworkId: string | null;
  classId: string;
  className: string;
  date: string | null;
  deadlineChanged: boolean;
  dueLabel: string;
  sourceUrl: string | null;
  sheets: Sheet[];
  progress: string;
  action: string;
  href: string;
  classroom: boolean;
  hasWork: boolean;
  ready: boolean;
};

type Input = {
  today: string;
  timezone: string;
  classes: Course[];
  assignments: AssignmentRow[];
  items: Item[];
  sheets: Sheet[];
  freshness: Freshness;
  moved: Map<string, string | null>;
};

function deadline(date: string | null, today: string, time?: string | null) {
  if (!date) return "No due date";
  const day = date === today ? "today" : date === addDays(today, 1) ? "tomorrow" : prettyDate(date);
  return `${date < today ? "Was due" : "Due"} ${day}${time ? ` at ${prettyTime(time)}` : ""}`;
}

export function selectWorkload({ today, timezone, classes, assignments, items, sheets, freshness, moved }: Input) {
  const due: StudentTask[] = [], catchUp: StudentTask[] = [], pending: StudentTask[] = [], closed: StudentTask[] = [], undated: StudentTask[] = [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const className = new Map(classes.map((c) => [c.id, c.name]));
  const seen = new Set<string>();
  const byItem = new Map<string, Sheet[]>();
  for (const s of sheets) byItem.set(s.classwork_id, [...(byItem.get(s.classwork_id) ?? []), s]);

  function add(a: AssignmentRow | null, item?: Item) {
    const classworkId = a?.classwork_id ?? item?.id ?? null;
    if (classworkId && seen.has(classworkId)) return;
    if (classworkId) seen.add(classworkId);
    if (a?.schoolwork?.state === "merged") return;
    const mine = classworkId ? byItem.get(classworkId) ?? [] : [];
    const stillOpen = item && (!item.classroom_status || /missing|assigned/i.test(item.classroom_status));
    const overdue = item?.due_date && item.due_date < today;
    const legacy = stillOpen && overdue && item.due_date! <= CATCH_UP_THROUGH;
    const missing = /missing/i.test(item?.classroom_status ?? "");
    // A Classroom worksheet or older item may predate the assignment import.
    if (!a && (!stillOpen || (!mine.length && !legacy && !missing))) return;
    const date = a ? a.due_date : item!.due_date;
    const time = date && item?.due_date === date ? item.due_time : null;
    if (a?.schoolwork?.time) a={...a,due_time:a.schoolwork.time};
    else if (a && time) a = { ...a, due_time: time };
    const state = a ? homeworkState(a, today) : overdue || missing ? "missing" : "todo";
    const id = a?.id ?? `classwork-${classworkId}`;
    const classId = a?.class_id ?? item!.class_id;
    const sourceUrl = a?.source_url ?? item?.source_url ?? null;
    const classroom = a?.schoolwork?.mode !== "paper" && Boolean(a?.schoolwork?.mode==="online" || classworkId || a?.classroom_status || sourceUrl?.includes("classroom.google.com/"));
    const answered = mine.reduce((n, s) => n + s.answered, 0);
    const total = mine.reduce((n, s) => n + s.total, 0);
    const docs = mine.reduce((n, s) => n + s.documents, 0);
    const ready = total > 0 && total === answered && !docs;
    const hasWork = answered > 0 || Boolean(item?.submitted?.length);
    const progress = [
      total ? `${answered} of ${total} written answers saved` : hasWork ? "File attached" : "",
      docs ? `${docs} ${docs === 1 ? "task" : "tasks"} in your document` : "",
      ready ? "Ready to submit" : answered ? "In progress" : "",
    ].filter(Boolean).join(" · ");
    const sheet = mine.find((s) => s.answered < s.total) ?? mine.find((s) => s.documents) ?? mine[0];
    // Old work marked done at home before Classroom was read: shown once more so it can be checked.
    const check = Boolean(legacy && a?.parent_mark === "done" && a.status !== "submitted" && a.status !== "graded");
    const sheetLink = Boolean(sheet && !check);
    const deadlineChanged = moved.get(id) === date;
    const task: StudentTask = {
      id, title: a?.title ?? item!.title, assignment: a, classworkId, classId, className: className.get(classId) ?? "",
      date, deadlineChanged, dueLabel: (deadlineChanged ? "Deadline changed · " : "") + deadline(date, today, a?.due_time ?? time),
      sourceUrl, sheets: mine, classroom, hasWork, ready, progress,
      href: sheetLink ? `/homework/work/${sheet.id}#resume` : sourceUrl ?? `/homework#task-${id}`,
      action: sheetLink ? ready ? "Finish handing in" : answered ? "Continue worksheet" : "Start worksheet"
        : !sourceUrl ? "View homework" : classroom ? check ? "Check in Classroom" : "Open in Classroom" : "Open assignment",
    };
    // Older work was bulk marked done before Classroom was available. Keep
    // conflicting records visible once, without treating them as submissions.
    if (check) pending.push(task);
    else if (state === "done" || state === "not_needed") closed.push(task);
    else if (state === "missing") catchUp.push(task);
    else if (date) due.push(task);
    else if (mine.length || a?.schoolwork) undated.push(task);
  }

  for (const a of assignments) add(a, a.classwork_id ? byId.get(a.classwork_id) : undefined);
  for (const item of items) if (item.kind !== "material" && item.kind !== "announcement") add(null, item);
  const byDate = (a: StudentTask, b: StudentTask) => (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
    (a.assignment?.due_time ?? "99").localeCompare(b.assignment?.due_time ?? "99");
  due.sort(byDate);
  pending.sort(byDate);
  closed.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  catchUp.sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.hasWork) - Number(a.hasWork) || byDate(b, a));
  const next = due.find((t) => t.date === today) ?? catchUp[0] ?? due[0] ?? undated[0] ?? null;
  const submitted = closed.filter(({ assignment: a, date }) => date && date >= addDays(today, -6) && date <= today &&
    a?.parent_mark !== "not_needed" && (a?.status === "submitted" || a?.status === "graded")).length;
  const win = submitted ? `You handed in ${submitted} ${submitted === 1 ? "assignment" : "assignments"} due in the past week.` : null;
  const last = freshness.lastOk;
  const stale = !last || freshness.stale || freshness.last?.ok === false || Boolean(last.problems?.length);
  const sync = last ? `Classroom last checked ${new Date(last.received_at).toLocaleString("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${stale ? ". Check Classroom for updates." : ""}`
    : "Classroom hasn’t synced yet. Check with your teacher for any other work.";
  const todayCount = due.filter((t) => t.date === today).length;
  const summary = [
    todayCount ? `${todayCount} due today` : stale ? "No deadlines listed for today" : "Nothing due today",
    catchUp.length && `${catchUp.length} to catch up`,
    pending.length && `${pending.length} to confirm`,
  ].filter(Boolean).join(" · ");
  const reason = next && next === catchUp[0] ? "Catch up" : next?.date === today ? "Start here" : next?.date ? "Get ahead" : next?.sheets.length ? "Open worksheet" : "Start here";
  return { today, classes, due, catchUp, pending, closed, undated, next, reason, summary, win, sync, stale };
}

export type StudentWorkload = ReturnType<typeof selectWorkload> & {reminders:Awaited<ReturnType<typeof notices>>["reminders"]};

// Fetch progress in batches, scoped to this student. Avoid retrieving worksheet
// passages and avoid a separate database call per assignment.
async function sheetCounts(studentId: string, closed: Set<string>) {
  const rows = must(await db().from("homework_sheets").select("id, title, classwork_id").eq("status", "ready").order("created_at"), "worksheets") as Pick<Sheet, "id" | "title" | "classwork_id">[];
  const result = rows.filter((s) => !closed.has(s.classwork_id)).map((s) => ({ ...s, answered: 0, total: 0, documents: 0 }));
  const index = new Map(result.map((s) => [s.id, s]));
  // The extractor caps worksheets at sixty questions.
  for (let i = 0; i < result.length; i += 15) {
    const qs = must(await db().from("homework_questions").select("id, sheet_id, in_doc_only").in("sheet_id", result.slice(i, i + 15).map((s) => s.id)), "worksheet questions") as { id: string; sheet_id: string; in_doc_only: boolean }[];
    const ids = qs.filter((q) => !q.in_doc_only).map((q) => q.id);
    const answered = new Set<string>();
    for (let j = 0; j < ids.length; j += 150) {
      const answers = must(await db().from("homework_answers").select("question_id, text").eq("student_id", studentId).in("question_id", ids.slice(j, j + 150)), "worksheet answers") as { question_id: string; text: string }[];
      for (const a of answers) if (a.text.trim()) answered.add(a.question_id);
    }
    for (const q of qs) {
      const sheet = index.get(q.sheet_id)!;
      if (q.in_doc_only) sheet.documents++;
      else {
        sheet.total++;
        if (answered.has(q.id)) sheet.answered++;
      }
    }
  }
  return result;
}

type KnownWork = { classes: Course[]; assignments: AssignmentRow[]; freshness: Freshness };

export async function studentWorkload(profile: Pick<Profile, "id" | "timezone">, now = new Date(), known?: KnownWork): Promise<StudentWorkload> {
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const [classes, assignments, items, freshness, changes] = await Promise.all([
    known ? null : db().from("classes").select("id, name, active").order("name"),
    known ? null : db().from("assignments").select("*"),
    db().from("classwork").select("id, class_id, kind, title, due_date, due_time, classroom_status, source_url, submitted").is("removed_at", null).neq("kind", "material").neq("kind", "announcement"),
    known?.freshness ?? classroomFreshness(now),
    db().from("homework_changes").select("assignment_id, to_value").eq("kind", "due").gte("created_at", since).order("created_at"),
  ]);
  const today = localDate(profile.timezone, now);
  const work = known?.assignments ?? must(assignments!, "assignments") as AssignmentRow[];
  const closed = new Set(work.flatMap((a) => a.classwork_id && ["done", "not_needed"].includes(homeworkState(a, today)) ? [a.classwork_id] : []));
  const sheets = await sheetCounts(profile.id, closed);
  const recent = must(changes, "deadline changes") as { assignment_id: string; to_value: string | null }[];

  return { ...selectWorkload({
    moved: new Map(recent.map((c) => [c.assignment_id, c.to_value])),
    today, timezone: profile.timezone, classes: known?.classes ?? must(classes!, "classes") as Course[],
    assignments: work, items: must(items, "classwork") as Item[], sheets, freshness,
  }), reminders:(await notices(today)).reminders };
}

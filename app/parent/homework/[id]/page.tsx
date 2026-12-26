import { schoolworkIndex,history } from "@/lib/schoolwork/view";
import { Evidence } from "@/components/classwork/Evidence";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AssignmentEditor } from "@/components/AssignmentEditor";
import { Attachments } from "@/components/classwork/Items";
import { WorkFeedback } from "@/components/coach/Feedback";
import { Badge, Card, H2 } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { latestFeedback } from "@/lib/coach/feedback";
import { sheetProgress } from "@/lib/coach/sheets";
import { localDate,prettyDate } from "@/lib/dates";
import { dueLabel, withDeadline } from "@/lib/parent-assignments";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassRow, ClassworkFileRow, ClassworkRow, ImportSourceId, Profile, QuestionSetRow } from "@/lib/types";
import { HomeworkStatus } from "../HomeworkStatus";

const sourceNames: Record<ImportSourceId, string> = {
  classroom: "Google Classroom", paste: "Pasted text", screenshot: "Uploaded image", json: "JSON import",
  sheet: "Spreadsheet", ics: "Calendar", email: "Email", gdoc: "Google Docs", seed: "Sample data",
};
const link = "font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2";
const fileBase = "/api/parent/classwork/file";

export default async function AssignmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ class?: string }> }) {
  await requirePage("parent");
  const { id } = await params;
  const { class: only } = await searchParams;
  const result = await db().from("assignments").select("*").eq("id", id).maybeSingle();
  if (result.error?.code === "22P02") notFound();
  const a = must(result, "assignment") as AssignmentRow | null;
  if (!a) notFound();

  const normalized=a.schoolwork?{index:await schoolworkIndex(true),log:await history(a.schoolwork.id)}:null;
  const post = a.classwork_id;
  const [students, courses, sources, item, copies, sheets, feedback, practice] = await Promise.all([
    db().from("profiles").select("display_name, timezone").eq("role", "student").limit(1),
    db().from("classes").select("id, name").order("name"),
    a.source_import_ids.length ? db().from("imports").select("source").in("id", a.source_import_ids) : null,
    post ? db().from("classwork").select("*").eq("id", post).maybeSingle() : null,
    post ? db().from("classwork_files").select("*").eq("classwork_id", post) : null,
    sheetProgress(post ? [post] : []),
    latestFeedback(post ? [post] : []),
    db().from("question_sets").select("id, title, status, needs_parent_review").eq("assignment_id", id).neq("status", "retired").order("created_at", { ascending: false }),
  ]);
  const student = (must(students, "student") as Pick<Profile, "timezone" | "display_name">[])[0];
  const timezone = student?.timezone ?? "America/New_York";
  const today = localDate(timezone);
  const classes = must(courses, "classes") as Pick<ClassRow, "id" | "name">[];
  const cls = classes.find((c) => c.id === a.class_id);
  const row = item ? must(item, "classwork") as ClassworkRow | null : null;
  const files = copies ? must(copies, "files") as ClassworkFileRow[] : [];
  const progress = post ? sheets.get(post) : null;
  const fb = post ? feedback.get(post) : null;
  const sets = must(practice, "practice") as Pick<QuestionSetRow, "id" | "title" | "status" | "needs_parent_review">[];
  const materials = a.materials.filter((m) => !row?.materials.some((f) => m === f.title || m === f.url));
  const source = row?.source_url ?? a.source_url;
  const origins = new Set(sources ? (must(sources, "sources") as { source: ImportSourceId }[]).map((i) => sourceNames[i.source]) : []);
  if (post || a.classroom_status || a.schoolwork) origins.add(sourceNames.classroom);
  const status = row?.classroom_status ?? a.classroom_status;
  const grade = row?.grade ?? a.grade;

  return (
    <div className="space-y-4 text-sm [overflow-wrap:anywhere]">
      <Link href={`/parent/homework${only === a.class_id ? `?class=${a.class_id}` : ""}#${a.id}`} className={link}>← Homework</Link>
      <div>
        <p className="text-stone-600">{cls && <Link className={link} href={`/parent/classes/${cls.id}`}>{cls.name}</Link>} · {a.type}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{a.title}</h1>
      </div>
      <Card className="space-y-3">
        <p className="text-base font-semibold">
          {a.due_date ? `${a.due_date < today ? "Was due" : a.due_date === today ? "Due today," : "Due"} ${dueLabel(withDeadline(a, row))}` : "No due date"}
        </p>
        {a.schoolwork&&normalized&&<>
          {row?.due_date&&row.due_date!==a.due_date&&<p>Original Classroom deadline · {prettyDate(row.due_date)}</p>}
          <Evidence index={normalized.index} id={a.schoolwork.id} parent/>
          {normalized.log.map((h,n)=>h.before_doc?.date&&h.before_doc.date!==h.after_doc.date?<p key={n}>{h.reason} · {h.before_doc.date} → {h.after_doc.date}</p>:null)}
          <Link className={link} href={"/parent/classwork/review?id="+a.schoolwork.id}>Review sources and changes</Link>
        </>}
        <HomeworkStatus a={a} today={today} name={student?.display_name} />
        <p className="text-stone-600">These marks change reminders here. They won’t submit work to Classroom.</p>
        <div className="space-y-1 border-t border-stone-200 pt-3">
          <p>Source · {[...origins].join(", ") || (source ? "Linked assignment" : "Not recorded")}
            {source && <> · <a className={link} href={source} target="_blank" rel="noreferrer">Open original</a></>}
          </p>
          {row?.removed_at && <Badge>Removed in Classroom</Badge>}
          {(status || grade) && <p>{status && `Classroom · ${status}`}{grade && `${status ? " · " : ""}Grade ${grade}`}</p>}
          {a.parent_edited && <p className="text-stone-600">Edited by parent</p>}
        </div>
        {a.description && <p className="whitespace-pre-line">{a.description}</p>}
        {a.note && <p className="text-stone-600">{a.note}</p>}
      </Card>
      {(!!row?.materials.length || materials.length > 0) && (
        <Card>
          <H2>Materials</H2>
          {row && <Attachments list={row.materials} copies={files} fileBase={fileBase} thumbs />}
          <ul>{materials.map((m, i) => <li key={i}>{/^https?:\/\//i.test(m) ? <a href={m} target="_blank" rel="noreferrer" className={link}>{m}</a> : m}</li>)}</ul>
        </Card>
      )}
      {(!!row?.submitted.length || progress || fb) && (
        <Card className="space-y-3">
          {row && row.submitted.length > 0 && <div><H2>Student files</H2><Attachments list={row.submitted} copies={files} fileBase={fileBase} /></div>}
          {progress && <p><strong>Worksheet</strong> · {progress.answered} of {progress.total} answered · {progress.checks} answer {progress.checks === 1 ? "check" : "checks"}</p>}
          {fb && <div id="feedback"><H2>Tutor feedback</H2><WorkFeedback fb={fb} open timezone={timezone} /></div>}
        </Card>
      )}
      {sets.length > 0 && (
        <Card>
          <H2>Practice</H2>
          <ul className="space-y-2">
            {sets.map((s) => <li key={s.id}>
              <Link className={link} href={`/parent/sets/${s.id}`}>Preview {s.title}</Link>{" "}
              <Badge tone={s.status === "ready" ? "green" : "amber"}>{s.status === "ready" ? "Ready" : s.needs_parent_review ? "Needs review" : "In preparation"}</Badge>
            </li>)}
          </ul>
        </Card>
      )}
      <AssignmentEditor a={a} classes={classes} detail />
    </div>
  );
}

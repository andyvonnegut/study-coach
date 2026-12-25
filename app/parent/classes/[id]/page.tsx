import Link from "next/link";
import { notFound } from "next/navigation";
import { AssignmentEditor } from "@/components/AssignmentEditor";
import { ClassworkTable } from "@/components/ClassworkTable";
import { ActionForm, Submit } from "@/components/Forms";
import { Badge, Card, Empty, H2, input, label } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { listClasses } from "@/lib/ingest";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ClassContextRow, ClassworkFileRow, ClassworkRow, ContextDoc, QuestionRow, QuestionSetRow } from "@/lib/types";
import { mergeClassInto, saveClass } from "../../actions";
import { ContextEditor } from "./ContextEditor";

const EMPTY: ContextDoc = { current_unit: null, topics_covered: [], skills: [], textbook: null, teacher_question_styles: [], upcoming_assessments: [], student_strengths: [], recurring_mistakes: [], notes: [] };

export default async function ClassPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePage("parent");
  const { id } = await params;
  const classes = await listClasses();
  const cls = classes.find((c) => c.id === id);
  if (!cls) notFound();
  const versions = must(await db().from("class_context").select("*").eq("class_id", id).order("version", { ascending: false }).limit(30), "context") as ClassContextRow[];
  const latest = versions[0] ?? null;
  const assignments = must(await db().from("assignments").select("*").eq("class_id", id).order("due_date", { ascending: false }).limit(60), "assignments") as AssignmentRow[];
  const classwork = must(await db().from("classwork").select("*").eq("class_id", id).order("position"), "classwork") as ClassworkRow[];
  const classworkFiles = classwork.length ? (must(await db().from("classwork_files").select("*").in("classwork_id", classwork.map((c) => c.id)), "classwork files") as ClassworkFileRow[]) : [];
  const sets = must(await db().from("question_sets").select("*").eq("class_id", id).order("created_at", { ascending: false }).limit(40), "sets") as QuestionSetRow[];
  const questions = sets.length ? (must(await db().from("questions").select("id, set_id, verification_status, is_spare").in("set_id", sets.map((s) => s.id)), "questions") as Pick<QuestionRow, "id" | "set_id" | "verification_status" | "is_spare">[]) : [];
  const counts = (setId: string) => {
    const qs = questions.filter((q) => q.set_id === setId);
    return { verified: qs.filter((q) => q.verification_status === "verified").length, failed: qs.filter((q) => q.verification_status === "failed").length, pending: qs.filter((q) => q.verification_status === "pending").length };
  };

  return (
    <div className="space-y-5">
      <p className="text-sm"><Link href="/parent/classes" className="text-indigo-700 underline">← Classes</Link></p>
      <h1 className="text-2xl font-bold tracking-tight">{cls.name} {!cls.active && <Badge>switched off</Badge>}</h1>

      <Card>
        <H2>Class details</H2>
        <ActionForm action={saveClass} className="grid gap-3 sm:grid-cols-3">
          <input type="hidden" name="id" value={cls.id} />
          <div><label className={label} htmlFor="name">Name</label><input id="name" name="name" defaultValue={cls.name} className={input} required /></div>
          <div><label className={label} htmlFor="teacher">Teacher</label><input id="teacher" name="teacher" defaultValue={cls.teacher ?? ""} className={input} /></div>
          <div><label className={label} htmlFor="subject">Subject</label><input id="subject" name="subject" defaultValue={cls.subject ?? ""} className={input} /></div>
          <label className="flex items-center gap-2 sm:col-span-3"><input type="checkbox" name="active" defaultChecked={cls.active} className="h-4 w-4 accent-indigo-600" /> Write practice for this class</label>
          <div className="sm:col-span-3"><Submit>Save</Submit></div>
        </ActionForm>
      </Card>

      <Card>
        <H2>What the tutor knows about this class {latest && <Badge tone="indigo">version {latest.version}</Badge>}</H2>
        {latest && latest.unsure.length > 0 && (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-semibold">Not sure about</p>
            <ul className="ml-5 list-disc">{latest.unsure.map((u, i) => <li key={i}>{u}</li>)}</ul>
          </div>
        )}
        {!latest && <p className="mb-4 text-sm text-stone-600">Nothing yet. It is built from imports on the daily run; you can also fill it in here.</p>}
        <ContextEditor key={latest?.version ?? 0} classId={cls.id} initialDoc={latest?.doc ?? EMPTY} initialPinned={cls.pinned_facts ?? []} />
      </Card>

      <Card>
        <H2>Version history</H2>
        {versions.length === 0 ? <Empty>No versions yet.</Empty> : (
          <ul className="space-y-2">
            {versions.map((v) => (
              <li key={v.id}>
                <details>
                  <summary className="cursor-pointer text-sm">
                    <span className="font-medium">Version {v.version}</span> · {v.created_at.slice(0, 10)} · <Badge>{v.trigger}</Badge> <span className="text-stone-700">{v.change_note}</span>
                  </summary>
                  <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-stone-100 p-3 text-xs">{JSON.stringify({ ...v.doc, pinned: v.pinned, unsure: v.unsure }, null, 2)}</pre>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <H2>Practice sets</H2>
        {sets.length === 0 ? <Empty>No sets yet.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {sets.map((s) => {
              const c = counts(s.id);
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <Link href={`/parent/sets/${s.id}`} className="text-indigo-700 underline">{s.title}</Link>
                  <span className="flex flex-wrap items-center gap-1.5 text-sm">
                    <Badge tone="green">{c.verified} verified</Badge>
                    {c.failed > 0 && <Badge tone="red">{c.failed} dropped</Badge>}
                    {c.pending > 0 && <Badge tone="amber">{c.pending} unchecked</Badge>}
                    <Badge tone={s.status === "ready" ? "green" : s.status === "retired" ? "gray" : "amber"}>{s.needs_parent_review && s.status !== "ready" ? "needs review" : s.status}</Badge>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <H2>Assignments</H2>
        {assignments.length === 0 ? <Empty>No assignments yet.</Empty> : <div className="space-y-2">{assignments.map((a) => <AssignmentEditor key={a.id} a={a} classes={classes} />)}</div>}
      </Card>

      <Card>
        <H2>Classwork {classwork.length > 0 && <Badge>{classwork.length} items</Badge>}</H2>
        <p className="-mt-1 mb-3 text-sm text-stone-600">Everything on this class&apos;s Classwork tab in Google Classroom{classwork.length > 0 && <>, as of {classwork.reduce((d, c) => (c.last_seen > d ? c.last_seen : d), "")}</>}. Attachments with a stored copy open here; the rest open in Classroom or Drive.</p>
        <ClassworkTable rows={classwork} files={classworkFiles} />
      </Card>

      {classes.length > 1 && (
        <Card>
          <H2>Same class under another name?</H2>
          <p className="mb-3 text-sm text-stone-600">If this is really one of your other classes (the school renamed it), merge it. Its homework, imports, notes and practice move to the class you pick and this entry goes away.{(cls.aliases ?? []).length > 0 && <> Also seen as: {(cls.aliases ?? []).join("; ")}.</>}</p>
          <ActionForm action={mergeClassInto} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="from" value={cls.id} />
            <div>
              <label className={label} htmlFor="into">Merge into</label>
              <select id="into" name="into" className={input} defaultValue="">
                <option value="" disabled>Choose a class</option>
                {classes.filter((c) => c.id !== cls.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <label className="flex items-center gap-2 pb-2.5 text-sm"><input type="checkbox" name="sure" className="h-4 w-4 accent-indigo-600" />Yes, merge (can&apos;t be undone)</label>
            <Submit secondary>Merge</Submit>
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

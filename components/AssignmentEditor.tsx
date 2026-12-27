"use client";

import Link from "next/link";
import { ActionForm, ConfirmSubmit, Submit } from "@/components/Forms";
import { input, label } from "@/components/ui";
import { deleteAssignment, saveAssignment } from "@/app/parent/actions";
import type { AssignmentRow, ClassRow } from "@/lib/types";

const TYPES = ["homework", "quiz", "test", "project", "reading"];
const STATUSES = ["assigned", "missing", "submitted", "graded", "unknown"];

/** One extracted assignment, correctable in place. */
export function AssignmentEditor({ a, classes, open, detail }: { a: AssignmentRow; classes: Pick<ClassRow, "id" | "name">[]; open?: boolean; detail?: boolean }) {
  return (
    <details open={open} className="rounded-xl border border-stone-200 bg-white">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2.5">
        <span className="font-medium">{detail ? "Correct or remove assignment" : a.title}</span>
        <span className="text-sm text-stone-500">
          {classes.find((c) => c.id === a.class_id)?.name} · {a.type} · {a.due_date ? `due ${a.due_date}` : "no due date"} · {a.status}
        </span>
      </summary>
      <div className="space-y-3 border-t border-stone-200 p-3">
        {!detail && <Link className="inline-block text-sm text-indigo-700 underline" href={`/parent/homework/${a.id}`}>View assignment</Link>}
        <ActionForm action={saveAssignment} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="id" value={a.id} />
          <div className="sm:col-span-2">
            <label className={label} htmlFor={`t-${a.id}`}>Title</label>
            <input id={`t-${a.id}`} name="title" defaultValue={a.title} className={input} required />
          </div>
          <div>
            <label className={label} htmlFor={`c-${a.id}`}>Class</label>
            <select id={`c-${a.id}`} name="class_id" defaultValue={a.class_id} className={input}>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor={`d-${a.id}`}>Due date</label>
            <input id={`d-${a.id}`} name="due_date" type="date" defaultValue={a.due_date ?? ""} className={input} />
          </div>
          <div>
            <label className={label} htmlFor={`y-${a.id}`}>Type</label>
            <select id={`y-${a.id}`} name="type" defaultValue={a.type} className={input}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </div>
          {a.classwork_id || a.gradebook ? (
            // The gradebook and Classroom decide this one: a status typed here would be put back at the next reading.
            <div>
              <input type="hidden" name="status" value={a.status} />
              <p className={label}>Status</p>
              <p className="text-sm text-stone-600">{a.status} · from {a.gradebook ? "the gradebook and Classroom" : "Classroom"}. Use Mark done or Not needed to overrule it.</p>
            </div>
          ) : (
            <div>
              <label className={label} htmlFor={`s-${a.id}`}>Status</label>
              <select id={`s-${a.id}`} name="status" defaultValue={a.status} className={input}>{STATUSES.map((t) => <option key={t}>{t}</option>)}</select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className={label} htmlFor={`x-${a.id}`}>Details</label>
            <textarea id={`x-${a.id}`} name="description" defaultValue={a.description} rows={3} className={input} />
          </div>
          <div className="sm:col-span-2"><Submit>Save correction</Submit></div>
        </ActionForm>
        <form action={deleteAssignment}>
          <input type="hidden" name="id" value={a.id} />
          {detail && <input type="hidden" name="detail" value="1" />}
          <ConfirmSubmit confirmLabel="Yes, remove it">Not a real assignment? Remove</ConfirmSubmit>
        </form>
      </div>
    </details>
  );
}

import { ActionForm, ConfirmSubmit, Submit } from "@/components/Forms";
import { Card, input, label } from "@/components/ui";
import { addDays, prettyDate } from "@/lib/dates";
import type { PlanItem } from "@/lib/student/plan";
import type { StudentWorkload } from "@/lib/student/workload";
import { changePlan } from "./actions";
import { TimePlan } from "./TimePlan";

type Classes = StudentWorkload["classes"];
const toggle = "cursor-pointer text-sm font-medium text-indigo-700 underline underline-offset-2";

function TaskForm({ task, classes }: { task?: PlanItem; classes: Classes }) {
  return (
    <ActionForm action={changePlan} className="mt-2 space-y-2">
      <input type="hidden" name="op" value={task ? "edit" : "add"} />
      {task?.id && <input type="hidden" name="id" value={task.id} />}
      <label className={label}>Task
        <input className={input} name="title" required maxLength={180} pattern=".*\S.*" defaultValue={task?.title} placeholder="Bring my notebook" />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className={label}>Class (optional)
          <select className={input} name="class_id" defaultValue={task?.class_id ?? ""}>
            <option value="">No class</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className={label}>Due date (optional)
          <input className={input} name="due_date" type="date" defaultValue={task?.due_date ?? ""} />
        </label>
      </div>
      <Submit>{task ? "Save changes" : "Save task"}</Submit>
    </ActionForm>
  );
}

function StepFields({ item }: { item: PlanItem }) {
  return (
    <>
      <input type="hidden" name="op" value="step" />
      <input type="hidden" name="assignment_id" value={item.assignment_id!} />
      <input type="hidden" name="step_key" value={item.step_key!} />
    </>
  );
}

export function Planner({ work, items, practice }: {
  work: StudentWorkload; items: PlanItem[]; practice?: { href: string; title: string };
}) {
  const { today, classes } = work;
  const open = items.filter((i) => !i.completed);
  const done = items.filter((i) => i.completed);
  const first = open[0];
  const dueNow = first?.due_date && first.due_date <= today;
  const forToday = open.filter((i) => i.due_date && i.due_date <= today);
  const visible = forToday.slice(0, 2);
  if (!visible.length && first && !first.assignment_id) visible.push(first);
  const later = open.slice(visible.length);
  const school = [...work.due.filter((t) => t.date === today), ...work.catchUp, ...work.due.filter((t) => t.date !== today), ...work.undated];
  const targets = school.slice(0, 2).map(({ title, href }) => ({ title, href }));
  if (first && (dueNow || !targets.length)) {
    const task = work.due.find((t) => t.id === first.assignment_id);
    const target = { title: task ? `${task.title} · ${first.title}` : first.title, href: task?.href ?? "#my-plan" };
    targets.splice(work.next && (work.next.date === today || work.catchUp.length) ? 1 : 0, 0, target);
  }

  function row(item: PlanItem) {
    const task = work.due.find((t) => t.id === item.assignment_id);
    const day = item.due_date;
    const when = !day ? "No date" : day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : prettyDate(day);
    const subject = classes.find((c) => c.id === item.class_id)?.name;
    return (
      <li key={item.id ?? `${item.assignment_id}-${item.step_key}`} className="py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 wrap-anywhere">
            <p className="text-sm text-stone-600">{[day && day < today && !item.completed ? `Past due · ${when}` : when, subject].filter(Boolean).join(" · ")}</p>
            {task && <a href={task.href} className={toggle}>{task.title}</a>}
            <p className={item.completed ? "text-stone-600 line-through" : "font-medium"}>{item.title}</p>
          </div>
          <ActionForm action={changePlan}>
            {task ? <><StepFields item={item} /><input type="hidden" name="due_date" value={day!} /></> :
              <><input type="hidden" name="op" value="toggle" /><input type="hidden" name="id" value={item.id!} /></>}
            <input type="hidden" name="completed" value={item.completed ? "0" : "1"} />
            <Submit secondary>{item.completed ? "Undo" : "Done"}<span className="sr-only"> · {item.title}</span></Submit>
          </ActionForm>
        </div>
        {task ? !item.completed && (
          <details className="mt-1">
            <summary className={toggle}>Move study step</summary>
            <p className="my-2 text-sm text-stone-600">The teacher’s deadline stays {prettyDate(task.date!)}.</p>
            <ActionForm action={changePlan}>
              <StepFields item={item} />
              <label className={label}>Study date
                <input name="due_date" type="date" required min={today} max={task.date!} defaultValue={day!} className={input} />
              </label>
              <Submit secondary>Move step</Submit>
            </ActionForm>
          </details>
        ) : (
          <details className="mt-1">
            <summary className={toggle}>Edit task</summary>
            <TaskForm task={item} classes={classes} />
            <ActionForm action={changePlan} className="mt-3">
              <input type="hidden" name="op" value="delete" />
              <input type="hidden" name="id" value={item.id!} />
              <ConfirmSubmit confirmLabel="Remove this task">Remove</ConfirmSubmit>
            </ActionForm>
          </details>
        )}
      </li>
    );
  }
  return (
    <Card>
      <div id="my-plan" className="scroll-mt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <h2 className="font-semibold">My plan{forToday.length > 0 && <span className="text-sm font-normal text-stone-600"> · {forToday.length} for today</span>}</h2>
          <details className="open:w-full">
            <summary className={toggle}>Add task</summary>
            <TaskForm classes={classes} />
          </details>
        </div>
        <TimePlan tasks={targets} practice={practice && { title: practice.title, href: practice.href }} />
        {visible.length > 0 && <ul className="divide-y divide-stone-100">{visible.map(row)}</ul>}
        {later.length > 0 && (
          <details className="mt-2">
            <summary className={toggle}>More tasks and study steps ({later.length})</summary>
            <ul className="divide-y divide-stone-100">{later.map(row)}</ul>
          </details>
        )}
        {done.length > 0 && (
          <details className="mt-2">
            <summary className="cursor-pointer text-sm font-medium text-emerald-800">Finished in my plan ({done.length})</summary>
            <ul className="divide-y divide-stone-100">{done.map(row)}</ul>
          </details>
        )}
      </div>
    </Card>
  );
}

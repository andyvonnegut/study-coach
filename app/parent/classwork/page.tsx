import Link from "next/link";
import { requirePage } from "@/lib/auth";
import { db, must } from "@/lib/supabase/admin";
import { Card, Empty } from "@/components/ui";
import { Evidence } from "@/components/classwork/Evidence";
import { kinds, type Item } from "@/lib/schoolwork/model";
import { schoolworkIndex, history } from "@/lib/schoolwork/view";
import { decide } from "./actions";

const priority = (i: Item) => ["assignment", "assessment", "update", "reminder"].includes(i.doc.kind);
const input = "block mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-base";
const button = "rounded-lg border border-stone-300 px-3 py-2 font-medium";
/** What was read out of teachers' posts and files, with the uncertain items first for a parent to settle. */
export default async function ParentClasswork({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; q?: string; all?: string; focus?: string }>;
}) {
  await requirePage("parent");
  const { id, q, all, focus } = await searchParams;
  const index = await schoolworkIndex(true);
  const classes = must(await db().from("classes").select("id,name,schoolwork_revision")) as {
    id: string;
    name: string;
    schoolwork_revision: number;
  }[];
  const pending = index.all.filter((i) => i.state === "review");
  const count = pending.length;
  const rows = index.all.filter(
    (i) =>
      i.state !== "merged" &&
      (id
        ? i.id === id
        : q
          ? [i.doc.title, i.doc.description, ...i.doc.topics].join(" ").toLowerCase().includes(q.toLowerCase())
          : all || (i.state === "review" && (!focus || priority(i)))),
  );
  if (!id && !q && !all)
    rows.sort((a, b) => Number(priority(b)) - Number(priority(a)) || (a.doc.date ?? "9999").localeCompare(b.doc.date ?? "9999"));
  const item = id ? rows[0] : null;
  const related = item
    ? index.all.filter((i) => i.id !== id && i.class_id === item.class_id && ["active", "cancelled"].includes(i.state))
    : [];
  const tasks = item
    ? (
        must(await db().from("assignments").select("id,title,due_date,schoolwork").eq("class_id", item.class_id)) as {
          id: string;
          title: string;
          due_date: string | null;
          schoolwork: unknown;
        }[]
      ).filter((a) => !a.schoolwork && !index.all.some((i) => i.assignment_id === a.id))
    : [];
  const log = item ? await history(item.id) : [];
  return (
    <div className="space-y-4 text-sm">
      <h1 className="text-2xl font-bold tracking-tight">Classwork</h1>
      <p className="text-stone-600">
        The tasks, tests, date changes and materials found in teachers’ posts and files. Anything that was not clear
        waits here for you to confirm, correct or dismiss.
      </p>
      <div className="flex flex-wrap gap-4 font-medium text-indigo-700">
        <Link href="?focus=tasks" aria-current={focus ? "page" : undefined} className={focus ? "underline" : ""}>
          Tasks and changes ({pending.filter(priority).length})
        </Link>
        <Link href="/parent/classwork" aria-current={!focus && !all && !q && !id ? "page" : undefined} className={!focus && !all && !q && !id ? "underline" : ""}>Needs review ({count})</Link>
        <Link href="?all=1" aria-current={all ? "page" : undefined} className={all ? "underline" : ""}>All items</Link>
      </div>
      {!id && !all && !q && (
        <p className="text-stone-600">
          These suggestions are waiting for you. They won’t change homework or reminders until you confirm them. Check for
          existing work before adding a new task.
        </p>
      )}
      <form className="flex items-end gap-2">
        <input
          className={input}
          name="q"
          aria-label="Search schoolwork"
          placeholder="Search titles, topics and notes"
          defaultValue={q}
        />
        <button className={button}>Search</button>
      </form>
      {!rows.length && <Empty>{q || id ? "No matching items." : "Nothing needs review."}</Empty>}
      {rows.map((i) => (
        <Card key={i.id}>
          <p className="text-xs text-stone-600">
            {classes.find((c) => c.id === i.class_id)?.name} · {i.doc.kind} · {i.state} {i.doc.date && " · " + i.doc.date}
          </p>
          <Link className="mt-1 block text-base font-semibold text-indigo-700" href={"?id=" + i.id}>
            {i.doc.title || "Check teacher instructions"} →
          </Link>
          {i.doc.issue && i.state === "review" && <p className="mt-1 text-amber-800">{i.doc.issue}</p>}
          {i.doc.intent === "cancel" && <p>Teacher cancellation</p>}
          <p className="mt-1">{i.doc.description}</p>
          {i.assignment_id && (
            <Link className="text-indigo-700 underline" href={"/parent/homework/" + i.assignment_id}>
              View homework
            </Link>
          )}
          <Evidence index={index} id={i.id} parent />
          {item && (
            <form className="mt-4 space-y-3 border-t border-stone-200 pt-3" action={decide}>
              <input type="hidden" name="id" value={i.id} />
              <input type="hidden" name="course" value={i.class_id} />
              <input type="hidden" name="revision" value={classes.find((c) => c.id === i.class_id)?.schoolwork_revision} />
              <label className="block">
                Title
                <input name="title" className={input} maxLength={300} defaultValue={i.doc.title} />
              </label>
              <label className="block">
                Requirements, one per line
                <textarea
                  className={input}
                  name="requirements"
                  rows={3}
                  maxLength={5000}
                  defaultValue={i.doc.requirements.join("\n")}
                />
              </label>
              <label className="block">
                How the work is done
                <select className={input} name="mode" defaultValue={i.doc.mode}>
                  <option value="unknown">Unspecified</option>
                  <option value="paper">On paper</option>
                  <option value="online">Online</option>
                  <option value="in_class">In class</option>
                </select>
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  Category
                  <select name="kind" className={input} defaultValue={i.doc.kind === "update" ? "assignment" : i.doc.kind}>
                    {kinds
                      .filter((k) => k !== "update")
                      .map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                  </select>
                </label>
                <label>
                  Date
                  <input className={input} type="date" name="date" defaultValue={i.doc.date ?? ""} />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                {i.doc.kind !== "update" && (
                  <button className="rounded-lg bg-indigo-600 px-3 py-2 font-medium text-white" name="operation" value="save">
                    {i.doc.target && i.state === "review" ? "Save as a separate item" : "Confirm and save"}
                  </button>
                )}
                <button className={button} name="operation" value="dismiss">
                  Dismiss
                </button>
                {i.assignment_id && (
                  <button className={button} name="operation" value="cancel">
                    Cancel work
                  </button>
                )}
              </div>
              {(related.length > 0 || tasks.length > 0) && (
                <details open={i.doc.kind === "update" || !!i.doc.target}>
                  <summary className="cursor-pointer font-medium">Combine with existing work</summary>
                  <select
                    aria-label="Existing work"
                    name="target"
                    className={input + " mb-2"}
                    defaultValue={related.find((r) => r.assignment_id === i.doc.target)?.id ?? i.doc.target ?? ""}
                  >
                    <option value="">Choose the same work</option>
                    {related.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.doc.title} · {r.doc.date}
                      </option>
                    ))}
                    {tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} · {t.due_date}
                      </option>
                    ))}
                  </select>
                  <button className={button} name="operation" value="merge">
                    {i.doc.intent === "cancel"
                      ? "Apply cancellation"
                      : i.doc.intent === "reschedule"
                        ? "Apply date change"
                        : "Merge into selected item"}
                  </button>
                </details>
              )}
              {index.sources(i.id).length > 1 && (
                <details>
                  <summary className="cursor-pointer font-medium">Separate a source</summary>
                  <select aria-label="Source to separate" className={input + " mb-2"} name="source">
                    {index.sources(i.id).map((s) => (
                      <option key={s.extraction_id + s.position} value={s.extraction_id + "." + s.position}>
                        {s.evidence.evidence}
                      </option>
                    ))}
                  </select>
                  <button className={button} name="operation" value="split">
                    Move to review
                  </button>
                </details>
              )}
              <h2 className="font-semibold">History</h2>
              {log.map((h, n) => (
                <p key={n}>
                  {h.reason} · {h.before_doc?.date && h.before_doc.date + " → "}
                  {h.after_doc.date ?? "Undated"} · {h.after_doc.state}
                </p>
              ))}
            </form>
          )}
        </Card>
      ))}
    </div>
  );
}

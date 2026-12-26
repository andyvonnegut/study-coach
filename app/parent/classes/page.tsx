import Link from "next/link";
import { ActionForm, Submit } from "@/components/Forms";
import { Badge, Card, H2, input, label } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { listClasses } from "@/lib/ingest";
import { createClass } from "../actions";

const link = "font-medium text-indigo-700 underline decoration-indigo-200 underline-offset-2";

export default async function ClassesPage() {
  await requirePage("parent");
  const classes = await listClasses();
  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-bold tracking-tight">Classes</h1>
      <Card>
        {classes.length ? <>
          <p className="mb-2 text-sm text-stone-600">Open a class to manage practice and tutor notes. Homework stays visible even when practice is off.</p>
          <ul className="divide-y divide-stone-100">
            {classes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/parent/classes/${c.id}`} className={link}>{c.name}</Link>
                  {c.teacher && <p className="text-sm text-stone-600">{c.teacher}</p>}
                </div>
                <Badge tone={c.active ? "indigo" : "gray"}>Practice {c.active ? "on" : "off"}</Badge>
              </li>
            ))}
          </ul>
        </> : <>
          <H2>Start with schoolwork</H2>
          <p className="text-sm text-stone-600"><Link href="/parent/add" className={link}>Add an assignment</Link> with its class name or <Link href="/parent/settings#classroom" className={link}>set up Classroom</Link>. Classes appear here as the work comes in.</p>
        </>}
      </Card>
      <Card>
        <H2>Add a class</H2>
        <ActionForm action={createClass} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <div><label className={label} htmlFor="name">Name</label><input id="name" name="name" className={input} required /></div>
          <div><label className={label} htmlFor="teacher">Teacher (optional)</label><input id="teacher" name="teacher" className={input} /></div>
          <Submit>Add</Submit>
        </ActionForm>
      </Card>
    </div>
  );
}

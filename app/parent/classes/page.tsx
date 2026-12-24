import Link from "next/link";
import { ActionForm, Submit } from "@/components/Forms";
import { Badge, Card, Empty, H2, input, label } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { listClasses } from "@/lib/ingest";
import { createClass } from "../actions";

export default async function ClassesPage() {
  await requirePage("parent");
  const classes = await listClasses();
  const on = classes.filter((c) => c.active);
  const off = classes.filter((c) => !c.active);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Classes</h1>
      <Card>
        <H2>Active</H2>
        {on.length === 0 ? <Empty>No active classes yet.</Empty> : (
          <ul className="divide-y divide-stone-100">
            {on.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                <Link href={`/parent/classes/${c.id}`} className="font-medium text-indigo-700 underline">{c.name}</Link>
                <span className="text-sm text-stone-500">{c.teacher ?? ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {off.length > 0 && (
        <Card>
          <H2>Switched off</H2>
          <p className="mb-2 text-sm text-stone-600">No practice is written for these. Open one to switch it on.</p>
          <ul className="flex flex-wrap gap-2">
            {off.map((c) => <li key={c.id}><Link href={`/parent/classes/${c.id}`}><Badge>{c.name}</Badge></Link></li>)}
          </ul>
        </Card>
      )}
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

import Link from "next/link";
import { AssignmentEditor } from "@/components/AssignmentEditor";
import { Badge, Card, Empty, H2, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { listClasses } from "@/lib/ingest";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ImportRow } from "@/lib/types";
import type { Extraction } from "@/lib/schemas";
import { AddForm } from "./AddForm";

const TONE = { processed: "green", pending: "amber", failed: "red", skipped: "gray" } as const;

export default async function AddPage({ searchParams }: { searchParams: Promise<{ class?: string; imports?: string; problem?: string; dup?: string }> }) {
  await requirePage("parent");
  const sp = await searchParams;
  const classes = await listClasses();
  const selected = classes.find((c) => c.id === sp.class)?.id ?? "";
  const ids = (sp.imports ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/.test(s)).slice(0, 50);
  const justAdded = ids.length ? (must(await db().from("imports").select("*").in("id", ids), "imports") as ImportRow[]) : [];
  const all = ids.length ? (must(await db().from("assignments").select("*").order("due_date"), "assignments") as AssignmentRow[]) : [];
  const found = all.filter((a) => a.source_import_ids.some((i) => ids.includes(i)));
  const recent = must(await db().from("imports").select("id, class_id, import_date, source, error, status").order("created_at", { ascending: false }).limit(15), "recent") as ImportRow[];
  const className = (id: string | null) => classes.find((c) => c.id === id)?.name ?? "—";

  return (
    <div className="space-y-4 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-bold tracking-tight">Add schoolwork</h1>
      {justAdded.length > 0 && (
        <Card>
          <H2>Check the results</H2>
          <div className="space-y-3">
            {sp.problem && <Notice tone="red">{sp.problem}</Notice>}
            {sp.dup && <Notice>{sp.dup === "1" ? "This was" : `${sp.dup} of these were`} already imported earlier, so nothing was duplicated.</Notice>}
            {justAdded.map((imp) => {
              const ex = imp.extraction as Extraction | null;
              const unit = ex?.unit_info;
              return (
                <div key={imp.id} className="text-sm text-stone-700">
                  <Badge tone={TONE[imp.status]}>{imp.status}</Badge>{" "}
                  {imp.class_id && <Link className="text-indigo-700 underline" href={`/parent/classes/${imp.class_id}`}>{className(imp.class_id)}</Link>}
                  {imp.status === "pending" && <span> Saved for the next daily run.</span>}
                  {imp.status === "skipped" && <span> · this class is switched off, so it wasn&apos;t read. Turn the class on under Classes.</span>}
                  {imp.error && imp.error !== sp.problem && <span className="text-red-700"> · {imp.error}</span>}
                  {ex?.contained_instructions && <span className="text-amber-800"> · The content contained text addressed to an AI. It was ignored.</span>}
                  {unit && (unit.current_unit || unit.topics.length > 0) && (
                    <p className="mt-1">Class notes · {[unit.current_unit, ...unit.topics].filter(Boolean).join(", ")}. The tutor reviews these during the next daily run.</p>
                  )}
                </div>
              );
            })}
            {found.length === 0 ? justAdded.every((i) => i.status === "processed") && <Empty>No assignments linked to this import. For homework, include the class, title and due date.</Empty> : (
              <>
                <p className="text-sm text-stone-600">{found.length} assignment{found.length > 1 ? "s" : ""}. Check the class and due date. Open an assignment to correct it.</p>
                {found.map((a) => <AssignmentEditor key={a.id} a={a} classes={classes} />)}
                <Link href="/parent/homework" className="block text-sm font-medium text-indigo-700 underline">Check Homework</Link>
              </>
            )}
          </div>
        </Card>
      )}

      <Card>
        <p className="mb-4 text-sm text-stone-600">Paste a teacher’s message or upload a file. Include the class and due date if you know them. You can check and correct what Study Coach finds.</p>
        <AddForm key={selected} initialClass={selected} classes={classes.map(({ id, name, active }) => ({ id, name, active }))} />
        <p className="mt-4 text-sm"><Link className="text-indigo-700 underline" href="/parent/settings#classroom">Set up automatic Classroom updates</Link></p>
      </Card>

      <Card>
        <details>
          <summary id="imports" className="cursor-pointer font-semibold">Recent imports</summary>
          {recent.length === 0 ? <Empty>Nothing imported yet.</Empty> : (
            <ul className="divide-y divide-stone-100 text-sm">
              {recent.map((imp) => (
                <li key={imp.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link className="text-indigo-700 underline" href={`/parent/add?imports=${imp.id}`}>{imp.import_date} · {imp.source} · {className(imp.class_id)}</Link>
                  <span className="flex max-w-full items-center gap-2">
                    {imp.error && <span className="max-w-xs truncate text-red-700" title={imp.error}>{imp.error}</span>}
                    <Badge tone={TONE[imp.status]}>{imp.status}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </Card>
    </div>
  );
}

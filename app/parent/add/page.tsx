import { AssignmentEditor } from "@/components/AssignmentEditor";
import { Badge, Card, Empty, H2, Notice } from "@/components/ui";
import { requirePage } from "@/lib/auth";
import { listClasses } from "@/lib/ingest";
import { db, must } from "@/lib/supabase/admin";
import type { AssignmentRow, ImportRow } from "@/lib/types";
import type { Extraction } from "@/lib/schemas";
import { AddForm } from "./AddForm";

const TONE = { processed: "green", pending: "amber", failed: "red", skipped: "gray" } as const;

export default async function AddPage({ searchParams }: { searchParams: Promise<{ imports?: string; problem?: string; dup?: string }> }) {
  await requirePage("parent");
  const sp = await searchParams;
  const classes = await listClasses();
  const ids = (sp.imports ?? "").split(",").filter((s) => /^[0-9a-f-]{36}$/.test(s)).slice(0, 50);
  const justAdded = ids.length ? (must(await db().from("imports").select("*").in("id", ids), "imports") as ImportRow[]) : [];
  const all = ids.length ? (must(await db().from("assignments").select("*").order("due_date"), "assignments") as AssignmentRow[]) : [];
  const found = all.filter((a) => a.source_import_ids.some((i) => ids.includes(i)));
  const recent = must(await db().from("imports").select("*").order("created_at", { ascending: false }).limit(15), "recent") as ImportRow[];
  const className = (id: string | null) => classes.find((c) => c.id === id)?.name ?? "—";

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight">Add information</h1>
      <Card>
        <AddForm classes={classes.map((c) => ({ id: c.id, name: c.name }))} />
      </Card>

      {justAdded.length > 0 && (
        <Card>
          <H2>What was understood</H2>
          <div className="space-y-3">
            {sp.problem && <Notice tone="red">{sp.problem} The import itself is saved and will be read on the next run.</Notice>}
            {sp.dup && <Notice>{sp.dup === "1" ? "This was" : `${sp.dup} of these were`} already imported earlier, so nothing was duplicated.</Notice>}
            {justAdded.map((imp) => {
              const ex = imp.extraction as Extraction | null;
              const unit = ex?.unit_info;
              return (
                <div key={imp.id} className="text-sm text-stone-700">
                  <Badge tone={TONE[imp.status]}>{imp.status}</Badge>{" "}
                  <span>Class: {className(imp.class_id)}</span>
                  {imp.status === "skipped" && <span> · this class is switched off, so it wasn&apos;t read. Turn the class on under Classes.</span>}
                  {imp.error && <span className="text-red-700"> · {imp.error}</span>}
                  {ex?.contained_instructions && <span className="text-amber-800"> · The content contained text addressed to an AI. It was ignored.</span>}
                  {unit && (unit.current_unit || unit.topics.length > 0) && (
                    <p className="mt-1">Unit information picked up: {[unit.current_unit, ...unit.topics].filter(Boolean).join(", ")}. It is folded into the class context on the next run.</p>
                  )}
                </div>
              );
            })}
            {found.length === 0 ? <Empty>No assignments were found in it.</Empty> : (
              <>
                <p className="text-sm text-stone-600">{found.length} assignment{found.length > 1 ? "s" : ""}. Open one to correct it.</p>
                {found.map((a) => <AssignmentEditor key={a.id} a={a} classes={classes} />)}
              </>
            )}
          </div>
        </Card>
      )}

      <Card>
        <H2>Recent imports</H2>
        {recent.length === 0 ? <Empty>Nothing imported yet.</Empty> : (
          <ul className="divide-y divide-stone-100 text-sm">
            {recent.map((imp) => (
              <li key={imp.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{imp.import_date} · {imp.source} · {className(imp.class_id)}</span>
                <span className="flex items-center gap-2">
                  {imp.error && <span className="max-w-xs truncate text-red-700" title={imp.error}>{imp.error}</span>}
                  <Badge tone={TONE[imp.status]}>{imp.status}</Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

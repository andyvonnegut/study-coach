"use server";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePage } from "@/lib/auth";
import { localDate } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import { isTask, kinds, type Item, type Source } from "@/lib/schoolwork/model";
import { commit, loadCourse } from "@/lib/schoolwork/process";
import { emptyChanges } from "@/lib/schoolwork/reconcile";

export async function decide(form: FormData) {
  const user = await requirePage("parent");
  const operation = z.enum(["save", "dismiss", "merge", "split", "cancel"]).parse(form.get("operation"));
  const today = localDate(user.timezone);
  const c = await loadCourse(z.uuid().parse(form.get("course")), today);
  const original = c.items.find((i) => i.id === form.get("id"));
  if (!original || original.state === "merged" || String(c.revision) !== form.get("revision"))
    throw new Error("Schoolwork changed. Refresh and try again.");
  const changes = emptyChanges();
  function write(i: Item, reason: string, absorb?: string) {
    const expected = c.assignments.find((a) => a.id === i.assignment_id)?.updated_at;
    changes.items.push({ ...i, locked: true, quiet: false, expected, reason, absorb });
  }
  const sources = must(await db().from("schoolwork_sources").select("*").eq("item_id", original.id)) as Source[];
  if (operation === "split") {
    const source = sources.find((s) => s.extraction_id + "." + s.position === form.get("source"));
    if (!source || sources.length < 2) throw new Error("Choose one of the combined sources.");
    const id = randomUUID();
    const doc = {
      ...original.doc,
      ...source.evidence,
      override: false,
      formal: null,
      issue: "Separated by parent",
      target: undefined,
    };
    write({ ...original, id, doc, state: "review", assignment_id: null }, "Separated by parent");
    const retained = sources.filter((s) => s !== source);
    const requirements = [...new Set(retained.flatMap((s) => s.evidence.requirements))];
    const topics = [...new Set(retained.flatMap((s) => s.evidence.topics))];
    const date =
      source.evidence.intent === "reschedule"
        ? (retained.find((s) => s.evidence.date)?.evidence.date ?? null)
        : original.doc.date;
    write({ ...original, doc: { ...original.doc, date, requirements, topics, override: true } }, "Parent kept remaining sources");
    changes.sources.push({ ...source, item_id: id });
  } else if (operation === "merge") {
    if (!form.get("target")) return;
    const choice = z.uuid().parse(form.get("target"));
    const target = c.items.find((i) => i.id === choice && i.id !== original.id && ["active", "cancelled"].includes(i.state));
    const a = c.assignments.find((a) => a.id === choice && !a.schoolwork && !c.items.some((i) => i.assignment_id === a.id));
    if (!target && !a) throw new Error("Choose an item from this class.");
    const id = target?.id ?? randomUUID();
    const d = original.doc;
    const base = target?.doc ?? {
      ...d,
      kind: a!.type === "quiz" || a!.type === "test" ? ("assessment" as const) : ("assignment" as const),
      title: a!.title,
      type: a!.type,
      date: a!.due_date,
      formal: a!.classwork_id ?? null,
      description: a!.description,
      issue: undefined,
      target: undefined,
    };
    const date = d.intent === "reschedule" ? z.iso.date().parse(form.get("date")) : (base.date ?? d.date);
    const doc = {
      ...base,
      date,
      override: true,
      time: date === base.date ? base.time : d.time,
      requirements: [...new Set([...base.requirements, ...d.requirements])],
      topics: [...new Set([...base.topics, ...d.topics])],
    };
    const aid = target?.assignment_id ?? a?.id ?? original.assignment_id;
    write(
      { ...original, state: "merged", assignment_id: aid === original.assignment_id ? null : original.assignment_id },
      "Merged by parent",
    );
    write(
      { id, class_id: c.id, doc, locked: true, assignment_id: aid, state: d.intent === "cancel" ? "cancelled" : "active" },
      "Merged by parent",
      original.assignment_id ?? undefined,
    );
    changes.sources = sources.map((s) => ({ ...s, item_id: id }));
  } else if (operation === "save") {
    const kind = z.enum(kinds).exclude(["update"]).parse(form.get("kind"));
    const date = z.iso
      .date()
      .nullable()
      .parse(form.get("date") || null);
    const title = z.string().trim().min(1).max(300).parse(form.get("title"));
    const doc = {
      ...original.doc,
      kind,
      mode: z.enum(["paper", "online", "in_class", "unknown"]).parse(form.get("mode")),
      requirements: [
        ...new Set(
          z
            .string()
            .max(5000)
            .parse(form.get("requirements"))
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ],
      title,
      date,
      override: true,
      time: original.doc.date === date ? original.doc.time : null,
      issue: undefined,
      target: undefined,
    };
    if (kind === "assessment" && doc.type !== "quiz") doc.type = "test";
    write(
      { ...original, doc, state: "active", assignment_id: original.assignment_id ?? (isTask(kind) ? randomUUID() : null) },
      "Confirmed by parent",
    );
  } else {
    write(
      { ...original, state: operation === "dismiss" ? "dismissed" : "cancelled" },
      operation === "dismiss" ? "Dismissed by parent" : "Cancelled by parent",
    );
  }
  await commit(c, changes, today);
  revalidatePath("/", "layout");
}

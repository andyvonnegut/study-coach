import { addDays } from "@/lib/dates";
import { db, must } from "@/lib/supabase/admin";
import type { ClassworkRow } from "@/lib/types";
import type { Item, Source, Doc } from "./model";

export async function schoolworkIndex(parent = false) {
  const [items, sources, extracts, posts, links, files] = await Promise.all([
    db().from("schoolwork_items").select("*").order("updated_at", { ascending: false }),
    db().from("schoolwork_sources").select("*"),
    db().from("schoolwork_extractions").select("id,classwork_id,file_id"),
    db().from("classwork").select("id,title,source_url,posted_date,removed_at"),
    db().from("schoolwork_relations").select("*"),
    db().from("classwork_files").select("id,title"),
  ]);
  const all = (must(items) as Item[]).filter((i) => parent || i.state === "active");
  const byId = new Map(all.map((i) => [i.id, i]));
  const rows = new Map((must(posts) as ClassworkRow[]).map((p) => [p.id, p]));
  const origins = new Map(
    (must(extracts) as { id: string; classwork_id: string; file_id: string | null }[]).map((x) => [x.id, x]),
  );
  const names = new Map((must(files) as { id: string; title: string }[]).map((f) => [f.id, f.title]));
  const evidence = (must(sources) as Source[]).flatMap((s) => {
    const e = origins.get(s.extraction_id);
    const post = e && rows.get(e.classwork_id);
    if (!post || !byId.has(s.item_id)) return [];
    return [
      {
        ...s,
        post,
        fileId: e.file_id,
        file: e.file_id ? names.get(e.file_id) : null,
        url: post.source_url?.startsWith("https://") ? post.source_url : null,
      },
    ];
  });
  const relations = must(links) as { item_id: string; related_id: string }[];
  const related = (id: string) =>
    relations.flatMap((l) => {
      const other = byId.get(l.item_id === id ? l.related_id : l.related_id === id ? l.item_id : "");
      return other ? [other] : [];
    });
  return { all, byId, evidence, related, sources: (id: string) => evidence.filter((s) => s.item_id === id) };
}
export type Index = Awaited<ReturnType<typeof schoolworkIndex>>;
export async function notices(today: string) {
  const data = must(await db().from("schoolwork_items").select("id,state,doc,class_id")) as Item[];
  return {
    review: data.filter((i) => i.state === "review").length,
    reminders: data
      .filter(
        (i) =>
          i.state === "active" &&
          i.doc.kind === "reminder" &&
          (i.doc.date ? i.doc.date >= today && i.doc.date <= addDays(today, 1) : i.doc.posted === today),
      )
      .map((i) => ({ title: i.doc.title, date: i.doc.date, classId: i.class_id })),
  };
}
export async function history(id: string) {
  return must(
    await db()
      .from("schoolwork_history")
      .select("before_doc,after_doc,reason,created_at")
      .eq("item_id", id)
      .order("created_at", { ascending: false }),
  ) as { before_doc: Doc | null; after_doc: Doc & { state: string }; reason: string; created_at: string }[];
}

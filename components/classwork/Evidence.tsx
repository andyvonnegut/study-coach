import type { Index } from "@/lib/schoolwork/view";
import { prettyDate } from "@/lib/dates";

export function Evidence({ index, id, parent = false }: { index: Index; id: string; parent?: boolean }) {
  const sources = index.sources(id);
  const related = index.related(id);
  if (!sources.length && !related.length) return null;
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer font-medium text-indigo-700">
        Teacher sources ({sources.length}){related.length ? " and related work" : ""}
      </summary>
      <ul className="mt-2 space-y-2 border-l-2 border-indigo-100 pl-3">
        {sources.map((s) => (
          <li key={s.extraction_id + s.position}>
            <p className="whitespace-pre-line wrap-anywhere">{s.evidence.evidence}</p>
            <p className="text-xs text-stone-600">
              {s.post.posted_date && prettyDate(s.post.posted_date)} ·{" "}
              {s.fileId ? (
                <a
                  className="text-indigo-700 underline"
                  href={`/api/${parent ? "parent" : "student"}/classwork/file/${s.fileId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {s.file || "Teacher file"}
                </a>
              ) : (
                s.post.title
              )}{" "}
              {s.url && (
                <a href={s.url} target="_blank" rel="noreferrer" className="text-indigo-700 underline">
                  Open post
                </a>
              )}
            </p>
          </li>
        ))}
        {related.map((i) => {
          const href = i.assignment_id
            ? (parent ? "/parent/homework/" : "/homework#task-") + i.assignment_id
            : index.sources(i.id).find((s) => s.url)?.url;
          return (
            <li key={i.id}>
              Related ·{" "}
              {href ? (
                <a href={href} className="text-indigo-700 underline">
                  {i.doc.title}
                </a>
              ) : (
                i.doc.title
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

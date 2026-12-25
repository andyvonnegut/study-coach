import { Badge, Empty } from "@/components/ui";
import { prettyDate } from "@/lib/dates";
import type { ClassworkFile, ClassworkFileRow, ClassworkRow } from "@/lib/types";

const STATUS_TONE = (s: string) => (/missing/i.test(s) ? "red" : /turned in|graded|returned/i.test(s) ? "green" : "gray") as "red" | "green" | "gray";
const short = (d: string | null) => (d ? prettyDate(d).replace(/^\w+, /, "") : "");

function Attachments({ list, copies, mine }: { list: ClassworkFile[]; copies: ClassworkFileRow[]; mine?: boolean }) {
  if (!list.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-stone-600">
      {list.map((f) => {
        const copy = copies.find((c) => c.url === f.url);
        return (
          <li key={f.url}>
            {mine && <span className="text-stone-500">Handed in: </span>}
            <a href={copy ? `/api/parent/classwork/file/${copy.id}` : f.url} target="_blank" rel="noreferrer" className="text-indigo-700 underline">{f.title}</a>
            {f.kind && <span className="text-stone-400"> · {f.kind}</span>}
            {copy && <span className="text-stone-400"> · <a href={f.url} target="_blank" rel="noreferrer" className="underline">in Drive</a></span>}
          </li>
        );
      })}
    </ul>
  );
}

/** A course's Classwork tab as Classroom lays it out: topics in page order, items under each. */
export function ClassworkTable({ rows, files }: { rows: ClassworkRow[]; files: ClassworkFileRow[] }) {
  if (!rows.length) return <Empty>Nothing on this class&apos;s Classwork tab yet. It is read from Google Classroom with `npm run classwork`.</Empty>;
  const topics: { name: string | null; items: ClassworkRow[] }[] = [];
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    const last = topics.at(-1);
    if (last && last.name === row.topic) last.items.push(row);
    else topics.push({ name: row.topic, items: [row] });
  }
  return (
    <div className="space-y-2">
      {topics.map((topic, i) => (
        <details key={`${topic.name}-${i}`} open={i === 0}>
          <summary className="cursor-pointer py-1 text-sm font-medium">{topic.name ?? "No topic"} <span className="font-normal text-stone-500">· {topic.items.length}</span></summary>
          <div className="overflow-x-auto">
            <table className="mt-1 w-full text-left text-sm">
              <thead className="text-xs text-stone-500">
                <tr><th className="py-1 pr-3 font-medium">Item</th><th className="py-1 pr-3 font-medium">Posted</th><th className="py-1 pr-3 font-medium">Due</th><th className="py-1 font-medium">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-stone-100 align-top">
                {topic.items.map((r) => {
                  const copies = files.filter((f) => f.classwork_id === r.id);
                  return (
                    <tr key={r.id}>
                      <td className="py-2 pr-3">
                        {r.source_url ? <a href={r.source_url} target="_blank" rel="noreferrer" className="font-medium text-indigo-700 underline">{r.title}</a> : <span className="font-medium">{r.title}</span>}
                        {r.kind !== "assignment" && <> <Badge>{r.kind}</Badge></>}
                        {r.description && <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-stone-600" title={r.description}>{r.description}</p>}
                        <Attachments list={r.materials} copies={copies} />
                        <Attachments list={r.submitted} copies={copies} mine />
                      </td>
                      <td className="whitespace-nowrap py-2 pr-3 text-stone-600">{short(r.posted_date ?? r.edited_date)}</td>
                      <td className="whitespace-nowrap py-2 pr-3 text-stone-600">{short(r.due_date)}</td>
                      <td className="py-2">{r.classroom_status && <Badge tone={STATUS_TONE(r.classroom_status)}>{r.classroom_status}</Badge>}{r.grade && <span className="ml-1 text-xs text-stone-600">{r.grade}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </div>
  );
}

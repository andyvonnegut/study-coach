import { Badge } from "@/components/ui";
import { homeworkState, parentStateLabel } from "@/lib/homework";
import type { Mark } from "@/lib/homework-marks";
import type { AssignmentRow } from "@/lib/types";
import { setHomeworkMark } from "../actions";

const TONE = { done: "green", not_needed: "gray", missing: "red", todo: "amber" } as const;

type Props = {
  a: AssignmentRow;
  today: string;
  list?: boolean;
  only?: string;
};

export function HomeworkStatus({ a, today, list, only }: Props) {
  const s = homeworkState(a, today);
  const button = (mark: Mark, label: string) => (
    <form action={setHomeworkMark}>
      <input type="hidden" name="id" value={a.id} />
      <input type="hidden" name="mark" value={mark} />
      {list && <input type="hidden" name="list" value="homework" />}
      {only && <input type="hidden" name="class" value={only} />}
      <button aria-label={`${label} · ${a.title}`} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50">{label}</button>
    </form>
  );
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone={TONE[s]}>{parentStateLabel(a, today)}</Badge>
      {s === "todo" || s === "missing" ? (
        <>{button("parent_done", "Mark done")}{button("not_needed", "Not needed")}</>
      ) : a.parent_mark ? button("parent_undo", "Undo") : null}
    </div>
  );
}

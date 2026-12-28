import { PRACTICE_TEXT_MAX } from "@/lib/practice/writing";

/** The character limit protects storage. The word count is only a writing aid. */
export function WritingCount({ value }: { value: string }) {
  const words = value.match(/\S+/g)?.length ?? 0;
  const full = value.length >= PRACTICE_TEXT_MAX;
  return (
    <span className={`text-xs tabular-nums ${full ? "font-semibold text-amber-800" : "text-stone-500"}`}>
      {words} {words === 1 ? "word" : "words"} · {full ? "Character limit reached" : `${value.length} / ${PRACTICE_TEXT_MAX} characters`}
    </span>
  );
}

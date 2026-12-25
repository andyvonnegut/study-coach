import Link from "next/link";
import { makePractice } from "@/app/(student)/lessons/actions";
import type { LibraryEntry } from "@/lib/practice/library";

const primary = "inline-flex rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700";
const secondary = "inline-flex rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-800 hover:bg-stone-50";

/** What the student can do with a set as it stands: wait for it, start it, carry on, or do it again. */
export function SetAction({ entry, big }: { entry: LibraryEntry; big?: boolean }) {
  const { set, state, active, finished } = entry;
  const size = big ? "px-5 py-3 text-base" : "";
  if (state === "writing" || state === "checking") {
    return <Link href={`/practice/sets/${set.id}`} className={`${secondary} ${size}`}>{state === "writing" ? "Being written…" : "Being checked…"}</Link>;
  }
  if (state === "with_parent") return <span className="text-sm text-stone-600">A parent needs to look at this one first.</span>;
  if (state === "failed") return <span className="text-sm text-stone-600">This one couldn&apos;t be written.</span>;
  // a plain link: the start route makes or resumes the run, then goes to it
  return <a href={`/practice/start?set=${set.id}`} className={`${primary} ${size}`}>{active ? "Continue" : finished.length ? "Practice again" : "Start practice"}</a>;
}

/** A button that asks for practice on these lessons. `fresh` asks for new questions on lessons that already have a set. */
export function MakePractice({ lessons, back, label, fresh, quiet }: { lessons: string[]; back: string; label: string; fresh?: boolean; quiet?: boolean }) {
  return (
    <form action={makePractice}>
      {lessons.map((id) => <input key={id} type="hidden" name="lesson" value={id} />)}
      <input type="hidden" name="back" value={back} />
      {fresh && <input type="hidden" name="fresh" value="1" />}
      <button type="submit" className={quiet ? secondary : primary}>{label}</button>
    </form>
  );
}

export const KIND_LABEL: Record<string, string> = {
  assignment: "Homework practice",
  test_review: "Test review",
  spaced_review: "Skills review",
  diagnostic: "Check-up",
  lesson: "Lesson practice",
  mixed: "Review",
};

export const PRACTICE_NOTICES: Record<string, string> = {
  limit: "Today's limit for new practice is reached. Sets you already have still work.",
  writing: "That practice is still being written.",
  unavailable: "New practice can't be written right now. Try again later.",
  gone: "One of those lessons isn't in Classroom any more.",
  cannot: "Practice couldn't be made from that. Pick lessons from one class that have notes or files.",
};

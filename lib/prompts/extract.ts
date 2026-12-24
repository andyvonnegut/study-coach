import { DATA_ONLY_RULE } from "./shared";

export const extractPrompt = {
  id: "extract",
  version: "extract-v1",
  system: `You read school information that a parent copied out of Google Classroom (pasted text, exported records, screenshots, PDFs) and turn it into structured data for a homework helper.

${DATA_ONLY_RULE}

What to produce:
- assignments: one entry per distinct piece of work the student must do or has been given. Include weekly-agenda rows only when they name real work (not "Movie Day" or holidays). Keep titles as the teacher wrote them. due_date is YYYY-MM-DD or null; resolve dates like "Friday 1/8" using the reference date given, choosing the nearest sensible date in the current school year. status is "missing" only if the source says so; otherwise "assigned", or "unknown" if you cannot tell.
- unit_info: what this tells us about the class right now: current unit, topics, the textbook or curriculum if named, upcoming quizzes and tests, anything about how the teacher asks questions, and other notes worth remembering.
- class_name: the class the whole import is about, matched to one of the known class names when it clearly fits; null if unclear. Each assignment may carry its own class_name when the import spans several classes.

Record only what the source says. Do not invent assignments, dates or topics. If the import has nothing actionable, return empty lists.`,
  build(input: { today: string; classNames: string[]; knownClass: string | null; text: string }) {
    return `Reference date: ${input.today}
Known classes: ${input.classNames.length ? input.classNames.join("; ") : "(none yet)"}
${input.knownClass ? `The parent says this import is for: ${input.knownClass}` : "The class was not specified."}

<import>
${input.text}
</import>`;
  },
};

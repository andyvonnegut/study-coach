/** Explain the teacher's task without generating an answer or rewriting student work. */
export function startingPoint(task: string, kind?: string, hasPassage = false) {
  if (kind === "multiple_choice") return "Read the question once without the choices. Predict an answer, then rule out choices that conflict with it.";
  if (kind === "test" || kind === "quiz") return "Close your notes and list what you remember. Open them again and pick one gap to practice.";
  if (kind === "project") return "Find what you need to hand in and how it will be graded. Write down the first thing you can make today.";
  if (/\b(compare|contrast|differ)\b/i.test(task)) return "Name the two things. Note one way they are alike and one way they differ, then check which the question asks for.";
  if (/\b(solve|calculate|equation|evaluate)\b/i.test(task)) return "Write down what you know and what you need to find. Choose one operation and show that step first.";
  if (hasPassage || /\b(evidence|quote|cite)\b/i.test(task)) return "Find a line in the text that relates to the question. State your idea in your own words, then explain how that line supports it.";
  if (kind === "fill_in") return "Read the words on either side of the gap. Decide what kind of word or number belongs there before you fill it in.";
  if (kind === "reading") return "Check which pages to read. After each section, pause and write down its main idea in your own words.";
  return "Pick out the action word in the question. Restate what it asks in your own words and jot down one fact you can use.";
}

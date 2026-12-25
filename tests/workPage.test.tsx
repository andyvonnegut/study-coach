import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(student)/homework/actions", () => ({ tickHomework: async () => undefined }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...rest }, children) }));

import { WorkClient, type WorkQuestion } from "@/app/(student)/homework/work/[sheetId]/WorkClient";
import type { WorkFeedbackRow } from "@/lib/coach/schema";

/** Made-up coursework. */
const fb: WorkFeedbackRow = { id: "f", classwork_id: "w", source: "sheet", sheet_id: "s", question_id: "q1", version: "v", state: "complete", level: "close", grade_level: 8, feedback: { summary: "It answers the question but gives no reason.", strengths: [], improve: [{ where: "", what: "Say what in the text shows this.", why: "A grade 8 answer points to evidence." }], unanswered: [] }, files: [], model: "m", prompt_version: "p", created_at: "2027-01-13T20:00:00Z" };
const q = (over: Partial<WorkQuestion>): WorkQuestion => ({ id: "q1", label: "1", prompt: "What happened to the fence?", kind: "short_answer", options: [], inDocOnly: false, answer: "", checksLeft: 5, feedback: null, ...over });

describe("the worksheet page", () => {
  const html = renderToStaticMarkup(
    createElement(WorkClient, {
      sheet: { id: "s", title: "The Storm: reading response", instructions: "Answer in complete sentences.", passage: "The wind took the fence.", docUrl: "https://docs.google.com/document/d/DOC1/edit" },
      questions: [q({ answer: "it broke", checksLeft: 4, feedback: fb }), q({ id: "q2", label: "2", prompt: "Which word fits?", kind: "multiple_choice", options: ["calm", "uneasy"] }), q({ id: "q3", label: "3", prompt: "Draw the yard.", kind: "other", inDocOnly: true })],
      whole: { feedback: null, checksLeft: 5 },
      meta: { className: "English 8", due: "due tomorrow", classroomUrl: "https://classroom.google.com/c/AAA/a/BBB/details", grade: 8 },
      tick: { id: "a1", ticked: false },
    }),
  );

  it("shows each question with an answer box, the saved answer and its feedback", () => {
    expect(html).toContain("The Storm: reading response");
    expect(html).toContain("English 8 · due tomorrow · 1 of 2 answered");
    expect(html).toContain("What happened to the fence?");
    expect(html).toContain(">it broke</textarea>");
    expect(html).toContain("Say what in the text shows this.");
    expect(html).toContain("4 checks left");
    expect(html).toContain("Check again");
    expect(html.match(/type="radio"/g)).toHaveLength(2);
  });

  it("sends drawing questions to the document, and ends with copying the answers over", () => {
    expect(html).toContain("This one needs the document itself");
    expect(html).toContain("Check everything");
    expect(html.match(/>Copy<\/button>/g)).toHaveLength(2); // one per question that can be answered here
    expect(html).toContain('href="https://docs.google.com/document/d/DOC1/edit"');
    expect(html).toContain("Open it in Classroom");
    expect(html).toContain("I did this");
    expect(html).toContain("it never gives you the answer or the words");
  });
});

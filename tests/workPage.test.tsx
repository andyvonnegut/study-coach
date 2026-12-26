import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...rest }, children) }));

import { WorkClient, numberedAnswers, type WorkQuestion } from "@/app/(student)/homework/work/[sheetId]/WorkClient";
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
      meta: { className: "English 8", classId: "eng", practiceId: "practice-1", due: "due tomorrow", classroomUrl: "https://classroom.google.com/c/AAA/a/BBB/details", grade: 8 },
    }),
  );

  it("shows each question with an answer box, the saved answer and its feedback", () => {
    expect(html).toContain("The Storm: reading response");
    expect(html).toContain("English 8 · due tomorrow · 1 of 2 written answers · 1 task in your document");
    expect(html).toContain("What happened to the fence?");
    expect(html).toContain(">it broke</textarea>");
    expect(html).toContain("Say what in the text shows this.");
    expect(html).toContain("4 checks left");
    expect(html).toContain("Check again");
    expect(html.match(/type="radio"/g)).toHaveLength(2);
  });

  it("returns to the first unfinished answer with help available before typing", () => {
    expect(html.match(/id="resume"/g)).toHaveLength(1);
    expect(html.indexOf('id="resume"')).toBeGreaterThan(html.indexOf("it broke"));
    expect(html.indexOf('id="resume"')).toBeLessThan(html.indexOf("Which word fits?"));
    expect(html).toContain("Help me start");
    expect(html).toContain("rule out choices");
    expect(html).toContain('href="/lessons?class=eng"');
    expect(html).toContain('href="/practice/start?set=practice-1"');
  });

  it("keeps gaps for missing and document-only questions in copied text", () => {
    const questions = [q({}), q({ id: "q2", inDocOnly: true }), q({ id: "q3" }), q({ id: "q4", label: "" })];
    expect(numberedAnswers(questions, { q1: " First ", q2: "Ignored", q3: " ", q4: "Last" })).toBe("1. First\n\n4. Last");
  });

  it("resumes at the hand-in checklist when writing is complete and shows an earlier pending mark", () => {
    const complete = renderToStaticMarkup(createElement(WorkClient, {
      sheet: { id: "s", title: "Weather", instructions: "", passage: "", docUrl: "https://example.org" },
      questions: [q({ answer: "Draft" }), q({ id: "q2", label: "2", prompt: "Draw the sky.", inDocOnly: true })],
      whole: { feedback: null, checksLeft: 5 },
      meta: { className: "English", due: null, classroomUrl: null, grade: null, awaiting: true },
    }));
    expect(complete).toMatch(/id="resume"[^>]*><div id="hand-in"/);
    expect(complete).toContain("Awaiting confirmation");
    expect(complete).not.toContain(">Undo<");
    expect(complete).not.toContain("<form");
    expect(complete).toContain("1 task in your document");
  });

  it("sends drawing questions to the document, and ends with copying the answers over", () => {
    expect(html).toContain("This one needs the document itself");
    expect(html).toContain("Check everything");
    expect(html).toContain("Copy all answers (1)");
    expect(html).toContain('href="#hand-in"');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html.match(/>Copy<\/button>/g)).toHaveLength(2); // one per question that can be answered here
    expect(html).toContain('href="https://docs.google.com/document/d/DOC1/edit"');
    expect(html).toContain("Open it in Classroom");
    // Handing in happens in Classroom: the student cannot mark it done here.
    expect(html).toContain("after it next checks Classroom");
    expect(html).not.toContain("I turned it in");
    expect(html).not.toContain("<form");
    expect(html).toContain("It never gives you the answer or the words");
  });
});

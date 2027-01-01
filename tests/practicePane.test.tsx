import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...rest }, children) }));

// Keep the dialog inline so the server renderer can inspect its controls.
vi.mock("react-dom", async (original) => ({
  ...await original<typeof import("react-dom")>(),
  createPortal: (children: React.ReactNode) => children,
}));

import { TeachModal } from "@/components/TeachModal";
import { WritingCount } from "@/components/practice/WritingCount";
import { PracticeClient } from "@/app/(student)/practice/[sessionId]/PracticeClient";
import { TutorPane } from "@/components/practice/TutorPane";
import type { ChatMessage, SessionView } from "@/lib/session/service";

/** Made-up practice throughout. */
const messages: ChatMessage[] = [
  { id: "m1", role: "student", content: "Do I flip the sign?", has_photo: false },
  { id: "m2", role: "tutor", content: "What happens when you divide both sides by a negative number?", has_photo: false },
];
const nothing = () => {};
const pane = (over: Partial<Parameters<typeof TutorPane>[0]>) =>
  renderToStaticMarkup(createElement(TutorPane, { messages, streaming: null, busy: false, next: null, solved: false, onSend: nothing, onTeach: nothing, onNext: nothing, ...over }));

describe("the tutor pane", () => {
  it("shows the conversation with a place to ask and both help buttons", () => {
    const html = pane({});
    expect(html).toContain("Do I flip the sign?");
    expect(html).toContain("divide both sides by a negative number");
    expect(html).toContain('placeholder="Ask the tutor…"');
    expect(html).toContain("I&#x27;m stuck");
    expect(html).toContain("Teach me");
    expect(html).not.toContain("Next question");
  });

  it("scrolls its messages inside itself, so they add nothing to its height, with the asking box outside the scrolling part", () => {
    const html = pane({});
    const list = html.match(/<div class="([^"]*)"><div class="([^"]*)" aria-live="polite">/);
    expect(list?.[1]).toContain("relative");
    expect(list?.[1]).toContain("flex-1");
    expect(list?.[2]).toContain("absolute inset-0");
    expect(list?.[2]).toContain("overflow-y-auto");
    // the scrolling part and the box it sits on both close before the form opens
    const inside = html.slice(html.indexOf('aria-live="polite"'), html.indexOf("<form"));
    expect(inside.match(/<\/div>/g)?.length).toBe((inside.match(/<div/g)?.length ?? 0) + 2);
  });

  it("has the Mute or Speak button beside its heading, starting on Mute", () => {
    const html = pane({});
    const button = html.match(/<button type="button" aria-pressed="(\w+)"[^>]*>(.*?)<\/button>/);
    expect(button?.[1]).toBe("false");
    expect(button?.[2]).toContain("Mute");
    expect(html.indexOf("Tutor</h2>")).toBeLessThan(html.indexOf('aria-pressed="false"'));
    expect(html.indexOf('aria-pressed="false"')).toBeLessThan(html.indexOf('aria-live="polite"'));
  });

  it("invites a question when nothing has been said, and shows a reply as it is written", () => {
    expect(pane({ messages: [] })).toContain("Ask here any time.");
    const thinking = pane({ messages: [], streaming: "" });
    expect(thinking).toContain("Thinking…");
    expect(thinking).not.toContain("Ask here any time.");
    expect(pane({ streaming: "Look at the sign of" })).toContain("Look at the sign of");
  });

  it("swaps the asking box for the button that moves on once the question is finished", () => {
    const html = pane({ next: "Next question →", solved: true });
    expect(html).toContain("Next question →");
    expect(html).toContain("bg-emerald-600");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Teach me");
  });
});

it("includes the current editable scratch draft inside Teach me even while the example is loading", () => {
  vi.stubGlobal("document", { body: {} });
  try {
    const html = renderToStaticMarkup(createElement(TeachModal, {
      open: true, onClose: nothing, sessionId: "s1", onRetry: nothing,
      example: { problem: "", steps: [], takeaway: "" }, writing: true, again: false, failed: null,
      scratch: "First idea\nSecond idea", onScratchChange: nothing,
    }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-controls="teach-notes"');
    const pad = html.match(/<textarea[^>]*aria-label="Scratch pad"[^>]*>/)?.[0];
    expect(pad).toMatch(/maxlength="4000"/i);
    expect(pad).not.toMatch(/disabled|readonly/i);
    expect(html).toContain("First idea\nSecond idea</textarea>");
    expect(html).toContain("Writing an example");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("draws the example visuals before the steps while Teach me is still writing", () => {
  vi.stubGlobal("document", { body: {} });
  try {
    const html = renderToStaticMarkup(createElement(TeachModal, {
      open: true, onClose: nothing, sessionId: "s1", onRetry: nothing,
      writing: true, again: false, failed: null, scratch: "", onScratchChange: nothing,
      example: { problem: "Read the graph.", figures: [
        { kind: "coordinate_plane", x_min: -4, x_max: 4, y_min: -4, y_max: 4, grid_step: 1, x_label: null, y_label: null, points: [],
          lines: [{ slope: 1, intercept: 2, style: "dashed", shade: "above", label: null }] },
        { kind: "table", title: "Values", columns: ["x", "y"], rows: [["1", "3"]] },
      ], steps: [{ ask: "", work: "Find the boundary.", why: "" }], takeaway: "" },
    }));
    expect(html).toContain('aria-label="Coordinate plane');
    expect(html).toContain('data-kind="half-plane"');
    expect(html).toContain('stroke-dasharray="7 5"');
    expect(html).toContain("Values</caption>");
    expect(html.indexOf("</table>")).toBeLessThan(html.indexOf("Find the boundary."));
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("the practice screen", () => {
  const view: SessionView = {
    session_id: "s1",
    set_title: "Inequalities warm-up",
    state: "active",
    position: 2,
    total: 5,
    question: { id: "q1", type: "expression", prompt: "Solve for x: -2x > 6", difficulty: 2, options: null, figure: null, draw_base: null },
    messages,
    tries: 1,
    summary: null,
  };
  const html = renderToStaticMarkup(createElement(PracticeClient, { initial: view }));
  const at = (label: string) => html.indexOf(`<section aria-label="${label}"`);

  it("has the scratch pad, the question, the answer box and the tutor as separate parts, in that order", () => {
    expect(html).toContain("Question 2 of 5");
    for (const label of ["Scratch pad", "Question", "Your answer", "Tutor chat"]) expect(html.split(`<section aria-label="${label}"`)).toHaveLength(2);
    expect(at("Scratch pad")).toBeLessThan(at("Question"));
    expect(at("Question")).toBeLessThan(at("Your answer"));
    expect(at("Your answer")).toBeLessThan(at("Tutor chat"));
  });

  it("provides a growing written answer and the same draft capacity in both boxes", () => {
    const initial: SessionView = { ...view, question: { ...view.question!, type: "short_answer", prompt: "Explain the pattern." } };
    const written = renderToStaticMarkup(createElement(PracticeClient, { initial }));
    expect(written.match(/<textarea[^>]+maxLength="4000"/gi)).toHaveLength(2);
    expect(written).toMatch(/<textarea id="answer" rows="5"[^>]*field-sizing-content[^>]*max-h-\[40dvh\]/);
    expect(written.match(/0 words/g)).toHaveLength(2);
    expect(html).toContain('<input id="answer"');
  });

  it("counts words across lines and warns at the character limit", () => {
    const count = (value: string) => renderToStaticMarkup(createElement(WritingCount, { value }));
    expect(count("one")).toContain("1 word ·");
    expect(count("  one  two\n\nthree\tfour ")).toContain("4 words");
    expect(count("x".repeat(4000))).toContain("Character limit reached");
  });

  it("keeps the tutor outside the answer box, so the conversation cannot move it", () => {
    const answer = html.slice(at("Your answer"), at("Tutor chat"));
    expect(answer).toContain("Check my answer");
    expect(answer.match(/<section/g)).toHaveLength(1);
    expect(answer.match(/<\/section>/g)).toHaveLength(1);
    expect(html.slice(at("Tutor chat"))).toContain("Do I flip the sign?");
  });

  it("puts the tutor in a third pane on very wide screens, pinned like the scratch pad", () => {
    expect(html).toMatch(/xl:grid-cols-\[minmax\(0,1fr\)_minmax\(0,1\.15fr\)_minmax\(0,1fr\)\]/);
    const tutor = html.slice(at("Tutor chat")).match(/class="([^"]*)"/)?.[1] ?? "";
    expect(tutor).toContain("xl:sticky");
    expect(tutor).toContain("xl:h-[calc(100dvh_-_var(--pane-top,7.5rem)_-_2.5rem)]");
  });

  it("gives the tutor what is left of the screen under the answer box on narrower screens", () => {
    const tutor = html.slice(at("Tutor chat")).match(/class="([^"]*)"/)?.[1] ?? "";
    expect(tutor).toContain("flex-1");
    expect(html).toMatch(/<div class="flex min-h-\[calc\(100dvh-1rem\)\] [^"]*xl:contents"><div class="contents /);
  });
});

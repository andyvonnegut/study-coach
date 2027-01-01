import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it } from "vitest";
import { ReportBuilder } from "@/app/parent/reports/ReportBuilder";
import { ReportView, type Details } from "@/components/ReportView";
import type { ReportItem, WeeklyReport } from "@/lib/reports";

const at = "2027-01-06T15:00:00Z";
const item: ReportItem = {
  number: 1, anchor: "problem-1", day: "2027-01-06", skill: "Fractions", set_title: "Unit six",
  question: { id: "q1", prompt: "PRIVATEQUESTION", type: "numeric", options: null, draw_base: null, figure: null, difficulty: 1 },
  result: "solved", tries: 1, hint_level: 2, taught: true,
  attempts: [{ at, verdict: "correct", scratch: "SCRATCH", answer: "ANSWER", has_photo: false }],
  tutor_chat: [{ at, role: "tutor", content: "CONVERSATION", has_photo: false }],
  teach_example: { problem: "LESSON", figures: [{ kind: "number_line", min: -4, max: 4, tick_step: 1, points: [], segments: [], rays: [{ from: 2, from_style: "open", direction: "left" }] }], steps: [], takeaway: "TAKEAWAY" },
  teach_chat: [{ at, role: "student", content: "FOLLOWUP", has_photo: false }],
};
const report: WeeklyReport = {
  from: "2027-01-04", to: "2027-01-10", totals: { worked: 2, solved: 2, first_try: 0, taught: 2 },
  items: [item, { ...item, anchor: "problem-2", number: 2, question: { ...item.question, prompt: "OMITTED" } }],
};
const props = { who: "Sam", className: "Math", tz: "America/New_York", from: report.from, report };

it("starts with only a summary and no confidential material or extra page", () => {
  const html = render(<ReportBuilder {...props} />);
  expect(html).toContain("Choose examples");
  expect(html).toContain("Summary only");
  expect(html).toContain("2 of 2 solved");
  expect(html).toContain("Fractions");
  expect(html).not.toMatch(/PRIVATEQUESTION|OMITTED|SCRATCH|ANSWER|CONVERSATION|LESSON|FOLLOWUP|break-before-page|<table/);
});

it("bounds the summary even in a busy week and keeps the date in empty reports", () => {
  const many = Array.from({ length: 100 }, (_, n) => ({ ...item, skill: `Topic ${n}` }));
  const html = render(<ReportView {...props} report={{ ...report, items: many }} />);
  expect(html.match(/Topic \d+/g)).toHaveLength(4);
  const empty = render(<ReportBuilder {...props} report={null} />);
  expect(empty).toContain("No practice was recorded");
  expect(empty).toContain("Jan 10, 2027");
  expect(empty).not.toContain("Choose examples");
});

it("adds only the selected example and explicitly chosen details", () => {
  const preview = (details: Details) => render(<ReportView {...props} selected={{ "problem-1": details }} />);
  const basic = preview({});
  expect(basic).toContain("PRIVATEQUESTION");
  expect(basic).toContain("ANSWER");
  expect(basic).not.toMatch(/OMITTED|SCRATCH|CONVERSATION|LESSON|FOLLOWUP/);
  const fields = { scratch: "SCRATCH", tutor: "CONVERSATION", lesson: "LESSON", lessonChat: "FOLLOWUP" };
  for (const [key, marker] of Object.entries(fields)) {
    const html = preview({ [key]: true });
    expect(html).toContain(marker);
    expect(html.includes('data-kind="dot dot-open"')).toBe(key === "lesson");
    for (const other of Object.values(fields)) if (other !== marker) expect(html).not.toContain(other);
    expect(html).not.toContain("OMITTED");
  }
});

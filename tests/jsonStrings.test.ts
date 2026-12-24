import { describe, expect, it } from "vitest";
import { JsonStrings } from "@/lib/jsonStrings";

const doc = {
  problem: 'Solve $3x + 2 \\le 20$ and say "why".',
  steps: [
    { ask: "What first?", work: "Subtract 2:\n$3x \\le 18$", why: "Undo the addition, {not} [the] other, way: round." },
    { ask: "", work: "Divide by 3: $x \\le 6$ ✓ café", why: "Undo the multiplication." },
  ],
  count: 2,
  ok: true,
  takeaway: "Undo in reverse order.",
};
const expected = [
  { path: ["problem"], value: doc.problem },
  { path: ["steps", 0, "ask"], value: doc.steps[0].ask },
  { path: ["steps", 0, "work"], value: doc.steps[0].work },
  { path: ["steps", 0, "why"], value: doc.steps[0].why },
  { path: ["steps", 1, "ask"], value: "" },
  { path: ["steps", 1, "work"], value: doc.steps[1].work },
  { path: ["steps", 1, "why"], value: doc.steps[1].why },
  { path: ["takeaway"], value: doc.takeaway },
];

describe("reading JSON strings while the JSON is still being written", () => {
  for (const [name, text] of [["compact", JSON.stringify(doc)], ["indented", JSON.stringify(doc, null, 2)], ["ASCII-escaped", JSON.stringify(doc).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)]] as const) {
    for (const size of [1, 2, 3, 7, 1000]) {
      it(`${name} JSON in chunks of ${size}: every value, in order, with its place`, () => {
        const reader = new JsonStrings();
        const got = [];
        for (let i = 0; i < text.length; i += size) got.push(...reader.feed(text.slice(i, i + size)));
        expect(got).toEqual(expected);
      });
    }
  }

  it("reports a value only once its closing quote has arrived", () => {
    const reader = new JsonStrings();
    expect(reader.feed('{"problem":"Solve it')).toEqual([]);
    expect(reader.feed(' now\\')).toEqual([]);
    expect(reader.feed('"')).toEqual([]); // an escaped quote, not the end
    expect(reader.feed('"')).toEqual([{ path: ["problem"], value: 'Solve it now"' }]);
  });
});

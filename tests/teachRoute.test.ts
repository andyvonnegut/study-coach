import { describe, expect, it, vi } from "vitest";
import type { TeachPiece } from "@/lib/session/teach";

/** The "Teach me" route: parts reach the browser while the example is still being written. */

vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  requireApi: async () => ({ id: "stu-1", role: "student" }),
}));

const teachExample = vi.fn();
vi.mock("@/lib/session/teach", () => ({ teachExample: (...a: unknown[]) => teachExample(...a) }));

import { HttpError } from "@/lib/auth";
import { POST } from "@/app/api/student/teach/route";

const ask = () => POST(new Request("http://test/api/student/teach", { method: "POST", body: JSON.stringify({ session_id: "5b0b4f0e-8a3b-4c59-9a55-0d6c1f0a7e11" }) }));
const example = { problem: "P", steps: [{ ask: "", work: "W", why: "" }, { ask: "", work: "X", why: "" }], takeaway: "T" };

async function lines(res: Response, onLine?: (line: { t: string }) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const out: { t: string }[] = [];
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = JSON.parse(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      out.push(line);
      onLine?.(line);
    }
  }
  return out;
}

describe("Teach me route", () => {
  it("sends each part when it is ready, then the stored example", async () => {
    let finishWriting = () => {};
    teachExample.mockImplementationOnce(async (_p: unknown, _s: string, emit: (e: TeachPiece) => void) => {
      emit({ t: "problem", v: "P" });
      emit({ t: "step", i: 0, part: "work", v: "W" });
      await new Promise<void>((r) => (finishWriting = r)); // the model is still writing
      emit({ t: "takeaway", v: "T" });
      return { example, view: { session_id: "s" } };
    });
    const res = await ask();
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const got = await lines(res, (line) => {
      // the first parts are readable before the example is finished
      if (line.t === "step") finishWriting();
    });
    expect(got.map((l) => l.t)).toEqual(["problem", "step", "takeaway", "done"]);
    expect(got.at(-1)).toMatchObject({ t: "done", example });
  });

  it("ends with a plain-words error when no example could be written", async () => {
    teachExample.mockRejectedValueOnce(new HttpError(502, "I couldn't put together a good example just now."));
    expect(await lines(await ask())).toEqual([{ t: "error", message: "I couldn't put together a good example just now." }]);
  });

  it("keeps writing (so the example is stored) after he closes the page", async () => {
    let stored = false;
    let emitLater = () => {};
    teachExample.mockImplementationOnce(async (_p: unknown, _s: string, emit: (e: TeachPiece) => void) => {
      emit({ t: "problem", v: "P" });
      await new Promise<void>((r) => (emitLater = r));
      emit({ t: "takeaway", v: "T" }); // nobody is listening any more: must not throw
      stored = true;
      return { example, view: { session_id: "s" } };
    });
    const res = await ask();
    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    emitLater();
    await vi.waitFor(() => expect(stored).toBe(true));
  });
});

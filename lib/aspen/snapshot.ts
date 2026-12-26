import { z } from "zod";

const text = z.string().trim().min(1).max(400);
const item = z.strictObject({
  course: text,
  title: text,
  due: z.iso.date().nullable(),
  assigned: z.iso.date().nullable(),
  // Preserve the portal's wording, including letter grades and special codes.
  score: text.nullable(),
});
const taken_at = z.iso.datetime();
export const aspenRun = z.union([
  z.strictObject({ taken_at, items: z.array(item).min(1).max(10000) }),
  z.strictObject({ taken_at, failure: z.enum(["signed_out", "incomplete"]) }),
]);
export type AspenItem = z.infer<typeof item>;
export type AspenBook = { taken_at: string; items: AspenItem[] };

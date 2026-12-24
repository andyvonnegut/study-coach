import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "./helpers/fakeDb";
import { mustImpl } from "./helpers/mocks";

let fake = new FakeDb();
vi.mock("@/lib/supabase/admin", () => ({ db: () => fake, BUCKET: "uploads", must: mustImpl }));

import { z } from "zod";
import { callStructured, monthUsage, setWritingAllowance } from "@/lib/llm";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const now = new Date();
const thisMonth = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
const lastMonth = iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)));
const spend = (day: string, purpose: string, cost_usd: number) => fake.from("llm_usage").insert({ day, purpose, model: "m", cost_usd });
const call = (purpose: string) =>
  callStructured({ purpose, tier: "light", promptVersion: "t", system: [], content: "x", schema: z.object({ ok: z.boolean() }) });

beforeEach(() => {
  fake = new FakeDb();
  vi.stubEnv("MONTHLY_SPEND_CAP_USD", "45");
  vi.stubEnv("PIPELINE_BUDGET_SHARE", "0.7");
  vi.stubEnv("ANTHROPIC_API_KEY", "");
});

describe("monthly budget", () => {
  it("counts this calendar month only, and separates set-writing from tutoring", async () => {
    await spend(lastMonth, "author", 30);
    await spend(thisMonth, "author", 2);
    await spend(thisMonth, "verify", 1);
    await spend(iso(now), "tutor", 0.5);
    const u = await monthUsage();
    expect(u.total).toBeCloseTo(3.5);
    expect(u.setWriting).toBeCloseTo(3);
  });

  it("releases the set-writing share evenly through the month", () => {
    const early = setWritingAllowance(45, 0.7, new Date(Date.UTC(2027, 0, 1)));
    const mid = setWritingAllowance(45, 0.7, new Date(Date.UTC(2027, 0, 15)));
    const end = setWritingAllowance(45, 0.7, new Date(Date.UTC(2027, 0, 31)));
    expect(early).toBeCloseTo((31.5 * 4) / 31);
    expect(mid).toBeGreaterThan(early);
    expect(end).toBeCloseTo(31.5); // never more than the share
  });

  it("stops every call at the monthly cap, before reaching the API", async () => {
    await spend(thisMonth, "tutor", 45);
    await expect(call("tutor")).rejects.toMatchObject({ code: "monthly_cap" });
    await expect(call("author")).rejects.toMatchObject({ code: "monthly_cap" });
    const status = fake.rows<{ llm_status: { code: string; message: string } | null }>("settings")[0].llm_status;
    expect(status?.code).toBe("monthly_cap"); // shown as a banner
    expect(status?.message).toMatch(/month/i);
  });

  it("pauses set-writing when its share is used, without touching tutoring or raising a banner", async () => {
    await spend(thisMonth, "author", 31.5);
    await expect(call("verify")).rejects.toMatchObject({ code: "pipeline_budget" });
    expect(fake.rows<{ llm_status: unknown }>("settings")[0].llm_status).toBeNull();
    // tutoring gets past the budget check (and then fails only because this test has no API key)
    await expect(call("tutor")).rejects.toMatchObject({ code: "auth" });
  });
});

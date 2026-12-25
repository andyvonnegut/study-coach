import { describe, expect, it, vi } from "vitest";
import { collectorOk } from "@/lib/auth";

describe("who may post a snapshot", () => {
  const ask = (token?: string) => new Request("https://app.example/api/ingest/classroom", { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const shared = "shared-token-for-tests-0000000000";
  const own = "collector-token-for-tests-1111111";

  it("takes the collector's own token as well as the shared one, and nothing else", () => {
    vi.stubEnv("INGEST_TOKEN", shared);
    vi.stubEnv("CLASSROOM_INGEST_TOKEN", own);
    expect(collectorOk(ask(shared))).toBe(true);
    expect(collectorOk(ask(own))).toBe(true);
    expect(collectorOk(ask("something-else-entirely-22222222"))).toBe(false);
    expect(collectorOk(ask())).toBe(false);
    vi.unstubAllEnvs();
  });

  it("ignores a collector token too short to be a secret", () => {
    vi.stubEnv("INGEST_TOKEN", shared);
    vi.stubEnv("CLASSROOM_INGEST_TOKEN", "short");
    expect(collectorOk(ask("short"))).toBe(false);
    vi.unstubAllEnvs();
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cronGate, isAuthorizedCron } from "@/lib/cron-auth";
import { getPacificHour } from "@/lib/pacific-time";

const SECRET = "test-only-secret-value";
const req = (headers: Record<string, string> = {}, url = "http://localhost/api/cron/x") => new Request(url, { headers });

beforeEach(() => vi.stubEnv("CRON_SECRET", SECRET));
afterEach(() => vi.unstubAllEnvs());

describe("cron guard", () => {
  it("no header → 401", () => {
    expect(isAuthorizedCron(req())).toBe(false);
    expect(cronGate(req())?.status).toBe(401);
  });

  it("wrong secret → 401", () => {
    expect(cronGate(req({ authorization: "Bearer not-the-secret" }))?.status).toBe(401);
    expect(cronGate(req({ authorization: SECRET }))?.status).toBe(401); // missing "Bearer "
    expect(cronGate(req({ authorization: `Bearer ${SECRET}x` }))?.status).toBe(401);
  });

  it("correct secret → allowed", () => {
    expect(isAuthorizedCron(req({ authorization: `Bearer ${SECRET}` }))).toBe(true);
    expect(cronGate(req({ authorization: `Bearer ${SECRET}` }))).toBeNull();
  });

  it("secret unset → 401 for everything, including 'Bearer undefined' and an empty bearer", () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(cronGate(req())?.status).toBe(401);
    expect(cronGate(req({ authorization: "Bearer undefined" }))?.status).toBe(401);
    expect(cronGate(req({ authorization: "Bearer " }))?.status).toBe(401);
    expect(cronGate(req({ authorization: `Bearer ${SECRET}` }))?.status).toBe(401);
  });

  it("the x-vercel-cron header alone no longer opens the gate", () => {
    expect(cronGate(req({ "x-vercel-cron": "1" }))?.status).toBe(401);
  });
});

describe("the gate no longer looks at the hour (WHEN a job runs is decided by the run log: src/lib/cron-runs.ts)", () => {
  const auth = { authorization: `Bearer ${SECRET}` };
  const at = (iso: string) => vi.setSystemTime(new Date(iso));

  it("with the secret it lets the call through at any Pacific hour, in winter and in summer", () => {
    for (const iso of ["2026-11-20T08:05:00Z", "2026-11-20T07:05:00Z", "2026-11-19T20:00:00Z", "2026-07-15T07:05:00Z", "2026-07-15T08:05:00Z", "2027-03-15T08:01:59Z"]) {
      at(iso);
      expect(cronGate(req(auth)), `${iso} (Pacific hour ${getPacificHour()})`).toBeNull();
    }
  });

  it("without the secret it is 401 at any hour, and ?force=1 changes nothing either way", () => {
    at("2026-11-20T08:05:00Z");
    expect(cronGate(req({}))?.status).toBe(401);
    expect(cronGate(req({}, "http://localhost/api/cron/x?force=1"))?.status).toBe(401);
    expect(cronGate(req(auth, "http://localhost/api/cron/x?force=1"))).toBeNull();
  });
});

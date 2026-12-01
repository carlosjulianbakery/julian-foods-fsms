/** The run log and the "once per Pacific date" rule that replaced the Pacific-hour-0 gate. No database: a stand-in keeps the one unique rule. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { NextResponse } from "next/server";

vi.mock("@/lib/prisma", async () => { const { cronRunModel } = await import("./helpers/cron-run-fake"); return { prisma: { cronRun: cronRunModel } }; });

import { cronLog, logOf, resetCronLog } from "./helpers/cron-run-fake";
import { CLAIMING_JOBS, CRON_MAX_DURATION_SECONDS, STALE_CLAIM_ERROR, STALE_CLAIM_MS, oncePerPacificDate, withHeartbeat, type CronJob } from "@/lib/cron-runs";
import { CRON_RUNS_SQL } from "@/lib/cron-runs-sql";
import { getPacificToday } from "@/lib/pacific-time";

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const req = (job: string, slot?: string) => new Request(`http://localhost/api/cron/${job}${slot ? `?slot=${slot}` : ""}`);
const ok = (body: unknown = { ok: true }) => async () => NextResponse.json(body);
/** Fires a job now; returns whether its work ran. */
async function fire(job: CronJob, slot: string, work: () => Promise<NextResponse> = ok()) {
  let ran = false;
  const res = await oncePerPacificDate(req(job, slot), job, async () => { ran = true; return work(); });
  return { ran, status: res.status, body: await res.json() };
}

beforeEach(() => {
  resetCronLog();
  at("2026-12-02T08:54:57Z"); // 12:54 AM Pacific on 12/02/2026
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

describe("one run per job and Pacific date", () => {
  it("the first firing of a Pacific date claims it and does the work; the row ends 'ok' with the job's own summary", async () => {
    const out = await fire("task-generator", "utc8", ok({ ok: true, statusUpdates: 4, reminders: { dueToday: 3 } }));
    expect(out).toMatchObject({ ran: true, status: 200, body: { ok: true, statusUpdates: 4 } });
    expect(cronLog.rows).toHaveLength(1);
    expect(cronLog.rows[0]).toMatchObject({ job: "task-generator", slot: "utc8", outcome: "ok", reason: null, error: null, summary: { ok: true, statusUpdates: 4, reminders: { dueToday: 3 } } });
    expect(cronLog.rows[0].pacificDate.toISOString()).toBe("2026-12-02T00:00:00.000Z");
    expect(cronLog.rows[0].startedAt.toISOString()).toBe("2026-12-02T08:54:57.000Z");
    expect(cronLog.rows[0].finishedAt).toBeInstanceOf(Date);
  });

  it("a later firing of the same date finds the claim, does nothing, and still leaves a 'skipped' heartbeat", async () => {
    at("2026-12-02T08:01:59Z");
    expect((await fire("shipstation-sync", "utc7")).ran).toBe(true);
    at("2026-12-02T08:59:06Z");
    const second = await fire("shipstation-sync", "utc8");
    expect(second).toEqual({ ran: false, status: 200, body: { skipped: true, reason: "already ran for 2026-12-02", pacificDate: "2026-12-02" } });
    expect(logOf("shipstation-sync")).toEqual(["2026-12-02 ok utc7", "2026-12-02 skipped utc8"]);
    expect(cronLog.rows[1]).toMatchObject({ reason: "already ran for 2026-12-02", summary: null });
    expect(cronLog.rows[1].finishedAt).toBeInstanceOf(Date);
  });

  it("a firing before Pacific midnight belongs to the day that already ran: skipped. The first one after midnight runs", async () => {
    at("2026-12-01T08:54:57Z"); // 12:54 AM on 12/01
    expect((await fire("task-generator", "utc8")).ran).toBe(true);
    at("2026-12-02T07:54:57Z"); // 11:54 PM on 12/01, the other entry
    const early = await fire("task-generator", "utc7");
    expect([early.ran, early.body.pacificDate]).toEqual([false, "2026-12-01"]);
    at("2026-12-02T08:54:57Z"); // 12:54 AM on 12/02
    expect((await fire("task-generator", "utc8")).ran).toBe(true);
    expect(logOf("task-generator")).toEqual(["2026-12-01 ok utc8", "2026-12-01 skipped utc7", "2026-12-02 ok utc8"]);
  });

  it("the Pacific date is taken at the moment of firing, to the second, on both sides of midnight", async () => {
    at("2026-12-02T07:59:59Z");
    expect(getPacificToday()).toBe("2026-12-01");
    await fire("check-stock-levels", "utc7");
    at("2026-12-02T08:00:00Z");
    expect(getPacificToday()).toBe("2026-12-02");
    await fire("check-stock-levels", "utc8");
    expect(logOf("check-stock-levels")).toEqual(["2026-12-01 ok utc7", "2026-12-02 ok utc8"]);
  });

  it("jobs do not block each other: each has its own claim for the date", async () => {
    for (const job of CLAIMING_JOBS) expect((await fire(job, "utc8")).ran, job).toBe(true);
    for (const job of CLAIMING_JOBS) expect((await fire(job, "utc8")).ran, job).toBe(false);
    expect(cronLog.rows.filter((r) => r.outcome === "ok")).toHaveLength(4);
    expect(cronLog.rows.filter((r) => r.outcome === "skipped")).toHaveLength(4);
  });

  it("both entries firing at the very same moment: exactly one does the work", async () => {
    const ran: string[] = [];
    const work = (slot: string) => async () => { ran.push(slot); return NextResponse.json({ ok: true }); };
    await Promise.all([oncePerPacificDate(req("task-generator", "utc7"), "task-generator", work("utc7")), oncePerPacificDate(req("task-generator", "utc8"), "task-generator", work("utc8"))]);
    expect(ran).toHaveLength(1);
    expect(cronLog.rows.map((r) => r.outcome).sort()).toEqual(["ok", "skipped"]);
  });
});

describe("failed runs, runs that never finished, and a log that cannot be written", () => {
  it("a failed run releases the claim, with what went wrong; the next firing retries and succeeds", async () => {
    at("2026-12-02T08:01:59Z");
    const first = await fire("shipstation-sync", "utc7", async () => NextResponse.json({ status: "error", errorMessage: "ShipStation API 503" }, { status: 500 }));
    expect([first.ran, first.status]).toEqual([true, 500]);
    expect(cronLog.rows[0]).toMatchObject({ outcome: "failed", error: "HTTP 500", summary: { status: "error", errorMessage: "ShipStation API 503" } });
    at("2026-12-02T08:59:06Z");
    expect((await fire("shipstation-sync", "utc8")).ran).toBe(true);
    expect(logOf("shipstation-sync")).toEqual(["2026-12-02 failed utc7", "2026-12-02 ok utc8"]);
  });

  it("a run where one part failed (HTTP 207) counts as failed, so the other entry runs the whole job again", async () => {
    await fire("task-generator", "utc7", async () => NextResponse.json({ ok: false, errors: ["calendar generation failed"] }, { status: 207 }));
    expect(cronLog.rows[0]).toMatchObject({ outcome: "failed", error: "HTTP 207" });
    expect((await fire("task-generator", "utc8")).ran).toBe(true);
  });

  it("a job that throws is recorded as failed with its message, and the error still reaches the caller", async () => {
    await expect(oncePerPacificDate(req("shipstation-sync", "utc7"), "shipstation-sync", async () => { throw new Error("ShipStation credentials not configured"); })).rejects.toThrow("ShipStation credentials not configured");
    expect(cronLog.rows[0]).toMatchObject({ outcome: "failed", error: "ShipStation credentials not configured" });
    expect((await fire("shipstation-sync", "utc8")).ran).toBe(true);
  });

  it("the stale threshold is 15 minutes: three times the longest a route may run, and less than the hour between the two entries", () => {
    expect(CRON_MAX_DURATION_SECONDS).toBe(300);
    expect(STALE_CLAIM_MS).toBe(15 * 60 * 1000);
    for (const route of ["cron/task-generator", "cron/sop-review-reminders", "cron/shipstation-sync"]) {
      expect(readFileSync(resolve(__dirname, "../../app/api", route, "route.ts"), "utf8"), route).toMatch(/export const maxDuration = 300;/);
    }
  });

  it("a 'running' claim older than 15 minutes (a function that timed out or died) is treated as failed and the next firing takes over", async () => {
    at("2026-12-02T08:01:59Z");
    // the first firing claims and never finishes
    cronLog.rows.push({ id: "dead", job: "task-generator", pacificDate: new Date("2026-12-02T00:00:00Z"), slot: "utc7", outcome: "running", startedAt: new Date("2026-12-02T08:01:59Z"), finishedAt: null, summary: null, error: null, reason: null });
    at("2026-12-02T08:16:58Z"); // 14 minutes 59 seconds later: still respected
    const tooSoon = await fire("task-generator", "utc8");
    expect(tooSoon).toMatchObject({ ran: false, body: { skipped: true, reason: "another run for 2026-12-02 is in progress" } });
    expect(cronLog.rows.find((r) => r.id === "dead")!.outcome).toBe("running");
    at("2026-12-02T08:17:00Z"); // 15 minutes and 1 second: stale
    const takeover = await fire("task-generator", "utc8");
    expect(takeover.ran).toBe(true);
    expect(cronLog.rows.find((r) => r.id === "dead")).toMatchObject({ outcome: "failed", error: STALE_CLAIM_ERROR });
    expect(cronLog.rows.find((r) => r.id === "dead")!.finishedAt.toISOString()).toBe("2026-12-02T08:17:00.000Z");
    expect(logOf("task-generator")).toEqual(["2026-12-02 failed utc7", "2026-12-02 skipped utc8", "2026-12-02 ok utc8"]);
  });

  it("a stale claim of ANOTHER date or ANOTHER job is left alone", async () => {
    cronLog.rows.push(
      { id: "other-day", job: "task-generator", pacificDate: new Date("2026-11-30T00:00:00Z"), slot: "utc8", outcome: "running", startedAt: new Date("2026-11-30T08:54:57Z") },
      { id: "other-job", job: "shipstation-sync", pacificDate: new Date("2026-12-02T00:00:00Z"), slot: "utc7", outcome: "running", startedAt: new Date("2026-12-02T08:01:59Z") },
    );
    expect((await fire("task-generator", "utc8")).ran).toBe(true);
    expect(cronLog.rows.find((r) => r.id === "other-day")!.outcome).toBe("running");
    expect(cronLog.rows.find((r) => r.id === "other-job")!.outcome).toBe("running");
  });

  it("if the run log cannot be written at all, the job runs anyway and the error goes to the server log", async () => {
    cronLog.failAll = true;
    const out = await fire("task-generator", "utc8", ok({ ok: true, statusUpdates: 2 }));
    expect(out).toMatchObject({ ran: true, status: 200, body: { ok: true, statusUpdates: 2 } });
    expect(cronLog.rows).toHaveLength(0);
    expect((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls.some((c) => String(c[0]).includes("the run log could not be written, running anyway"))).toBe(true);
    // …and with the log down both entries run: the jobs are safe to repeat, the log is not allowed to stop them
    expect((await fire("task-generator", "utc7")).ran).toBe(true);
  });

  it("if only the insert fails (not a claim conflict), the job still runs", async () => {
    cronLog.failCreate = true;
    expect((await fire("check-stock-levels", "utc8")).ran).toBe(true);
    expect(cronLog.rows).toHaveLength(0);
  });

  it("if the end of the run cannot be recorded, the job's answer is still returned", async () => {
    cronLog.failUpdate = true;
    const out = await fire("task-generator", "utc8", ok({ ok: true }));
    expect(out).toMatchObject({ ran: true, status: 200 });
    expect(cronLog.rows[0].outcome).toBe("running"); // it will be released as stale by a later firing
  });

  it("a very large summary is not stored whole", async () => {
    await fire("sop-review-reminders", "utc8", ok({ rows: Array.from({ length: 2000 }, (_, i) => ({ sop: `SOP ${i}`, stage: "none" })) }));
    expect(cronLog.rows[0]).toMatchObject({ outcome: "ok", summary: { truncated: true, status: 200 } });
  });
});

describe("a skipped night is caught up on the next firing", () => {
  it("winter: nothing fired on the night of 12/02; the 11 PM firing of that same Pacific date does the work, and the usual one follows after midnight", async () => {
    at("2026-12-01T08:54:57Z");
    await fire("task-generator", "utc8"); // 12/01, as usual
    // night of 12/02: neither entry fires
    at("2026-12-03T07:54:57Z"); // 11:54 PM on 12/02
    const caughtUp = await fire("task-generator", "utc7");
    expect(caughtUp.ran).toBe(true);
    at("2026-12-03T08:54:57Z"); // 12:54 AM on 12/03
    expect((await fire("task-generator", "utc8")).ran).toBe(true);
    expect(logOf("task-generator")).toEqual(["2026-12-01 ok utc8", "2026-12-02 ok utc7", "2026-12-03 ok utc8"]);
  });

  it("summer: the first entry does not fire; the second, an hour later, does the work instead of being skipped", async () => {
    at("2027-07-15T08:54:57Z"); // 1:54 AM Pacific (daylight time); the 07:xx entry never came
    const out = await fire("task-generator", "utc8");
    expect([out.ran, getPacificToday()]).toEqual([true, "2027-07-15"]);
  });
});

describe("every season, every delay: exactly one run per Pacific date", () => {
  /** The gated entries of vercel.json: the minute each is scheduled at, in the 07 and the 08 UTC hour. */
  const ENTRIES: [CronJob, number][] = [["task-generator", 0], ["sop-review-reminders", 5], ["check-stock-levels", 20], ["shipstation-sync", 40]];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const addDays = (day: string, n: number) => iso(new Date(new Date(`${day}T00:00:00Z`).getTime() + n * 86_400_000));

  /** Fires both entries of a job every night from `from` to `to`, each `delay` minutes after its scheduled minute, in the order they really happen. */
  async function simulate(job: CronJob, minute: number, delay7: number, delay8: number, from: string, to: string) {
    resetCronLog();
    const work: Record<string, number> = {};
    const firings: { t: number; slot: string }[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      firings.push({ t: Date.parse(`${day}T07:00:00Z`) + (minute + delay7) * 60_000, slot: "utc7" });
      firings.push({ t: Date.parse(`${day}T08:00:00Z`) + (minute + delay8) * 60_000, slot: "utc8" });
    }
    firings.sort((a, b) => a.t - b.t);
    for (const f of firings) {
      vi.setSystemTime(new Date(f.t));
      await oncePerPacificDate(req(job, f.slot), job, async () => { const d = getPacificToday(); work[d] = (work[d] ?? 0) + 1; return NextResponse.json({ ok: true }); });
    }
    return work;
  }
  const expectOnceEach = (work: Record<string, number>, from: string, to: string, label: string) => {
    for (let day = from; day <= to; day = addDays(day, 1)) expect(work[day], `${label} on ${day}`).toBe(1);
  };

  it.each([
    ["03/08/2026 (daylight time starts)", "2026-03-08"], ["11/01/2026 (standard time returns)", "2026-11-01"],
    ["03/14/2027 (daylight time starts)", "2027-03-14"], ["11/07/2027 (standard time returns)", "2027-11-07"],
  ])("around %s", async (_name, change) => {
    const [from, to] = [addDays(change, -4), addDays(change, 4)];
    const delays = [0, 19, 22, 40, 55, 59];
    for (const [job, minute] of ENTRIES) for (const d7 of delays) for (const d8 of delays) {
      const work = await simulate(job, minute, d7, d8, from, to);
      // every Pacific date that has a firing after its midnight in the simulated span gets exactly one run
      expectOnceEach(work, addDays(from, 0), addDays(to, 0), `${job} delays ${d7}/${d8}`);
    }
  }, 120_000);

  it("any firing delay from 0 to 59 minutes, for every entry, in winter and in summer", async () => {
    for (const [from, to] of [["2026-12-01", "2026-12-05"], ["2027-07-10", "2027-07-14"]]) {
      for (const [job, minute] of ENTRIES) for (let delay = 0; delay <= 59; delay++) {
        const work = await simulate(job, minute, delay, delay, from, to);
        expectOnceEach(work, from, to, `${job} delay ${delay}`);
        expect(cronLog.rows.filter((r) => r.outcome === "ok").length + cronLog.rows.filter((r) => r.outcome === "skipped").length).toBe(cronLog.rows.length);
        expect(cronLog.rows).toHaveLength(10); // every firing left a row
      }
    }
  }, 120_000);

  it("the case the old hour gate would have lost: ShipStation in summer, with the delays seen in production (22 and 19 minutes)", async () => {
    const work = await simulate("shipstation-sync", 40, 22, 19, "2027-03-15", "2027-03-19");
    expectOnceEach(work, "2027-03-15", "2027-03-19", "shipstation");
    // 08:01:59 UTC is 1:01 AM Pacific in daylight time: outside "hour 0", inside "not yet run today"
    expect(logOf("shipstation-sync").slice(0, 2)).toEqual(["2027-03-15 ok utc7", "2027-03-15 skipped utc8"]);
  });

  it("with the delays seen in production in winter, ShipStation now syncs once a night instead of twice", async () => {
    const work = await simulate("shipstation-sync", 40, 22, 19, "2026-12-02", "2026-12-06");
    expectOnceEach(work, "2026-12-02", "2026-12-06", "shipstation");
    expect(cronLog.rows.filter((r) => r.outcome === "skipped")).toHaveLength(5);
  });
});

describe("heartbeat only (the 624 monthly auto-submit): no claim, the job decides for itself", () => {
  it("each call runs the job and leaves a row; nothing is ever skipped by the log", async () => {
    at("2027-01-01T08:25:00Z"); // 12:25 AM Pacific on 01/01/2027
    let ran = 0;
    const work = async () => { ran++; return NextResponse.json({ success: true, currentMonth: "2027-01", processed: [] }); };
    const res = await withHeartbeat(req("monthly-cleaning-624-auto-submit"), "monthly-cleaning-624-auto-submit", work);
    expect(await res.json()).toEqual({ success: true, currentMonth: "2027-01", processed: [] });
    expect(cronLog.rows[0]).toMatchObject({ job: "monthly-cleaning-624-auto-submit", outcome: "ok", slot: null, summary: { success: true, processed: [] } });
    // a second call the same date still runs the job; its heartbeat is kept without breaking the one-ok-per-date rule
    await withHeartbeat(req("monthly-cleaning-624-auto-submit"), "monthly-cleaning-624-auto-submit", work);
    expect(ran).toBe(2);
    expect(cronLog.rows.map((r) => r.outcome)).toEqual(["ok", "skipped"]);
    expect(cronLog.rows[1].reason).toMatch(/ran again on 2027-01-01/);
  });
  it("a failure is recorded as failed; a log that cannot be written changes nothing for the job", async () => {
    const res = await withHeartbeat(req("monthly-cleaning-624-auto-submit"), "monthly-cleaning-624-auto-submit", async () => NextResponse.json({ error: "Auto-submit failed" }, { status: 500 }));
    expect(res.status).toBe(500);
    expect(cronLog.rows[0]).toMatchObject({ outcome: "failed", error: "HTTP 500" });
    cronLog.failAll = true;
    const again = await withHeartbeat(req("monthly-cleaning-624-auto-submit"), "monthly-cleaning-624-auto-submit", ok({ success: true }));
    expect(again.status).toBe(200);
  });
});

describe("the database setup", () => {
  const all = CRON_RUNS_SQL.join(";\n");
  it("only adds: one table and two indexes, every statement repeatable", () => {
    expect(CRON_RUNS_SQL).toHaveLength(3);
    expect(CRON_RUNS_SQL.every((s) => /^CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS cron_runs/.test(s))).toBe(true);
    expect(all).not.toMatch(/\b(ALTER TABLE|ALTER TYPE|DROP |TRUNCATE|INSERT INTO|DELETE FROM|UPDATE \w+ SET|REFERENCES)\b/i);
  });
  it("the rule is a partial unique index: one running-or-ok row per job and Pacific date; skipped and failed rows are free", () => {
    expect(all).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS cron_runs_claim_key ON cron_runs (job, "pacificDate") WHERE outcome IN ('running','ok')`);
    expect(all).toContain(`CREATE INDEX IF NOT EXISTS cron_runs_job_idx ON cron_runs (job, "startedAt")`);
    expect(all).toContain(`id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text`);
    expect(all).toContain(`"pacificDate" DATE NOT NULL`);
  });
  it("the Prisma model matches the table, column for column", () => {
    const schema = readFileSync(resolve(__dirname, "../../../prisma/schema.prisma"), "utf8");
    const block = schema.slice(schema.indexOf("model CronRun {"), schema.indexOf("\n}", schema.indexOf("model CronRun {")));
    expect(block).toContain('@@map("cron_runs")');
    const modelColumns = block.split("\n").map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z]\w*$/.test(w) && w !== "model").sort();
    const sqlColumns = CRON_RUNS_SQL[0].split("\n").slice(1).map((l) => l.trim()).filter((l) => l !== ")").map((l) => l.split(/\s+/)[0].replace(/"/g, "")).sort();
    expect(modelColumns).toEqual(sqlColumns);
    expect(sqlColumns).toEqual(["error", "finishedAt", "id", "job", "outcome", "pacificDate", "reason", "slot", "startedAt", "summary"]);
  });
  it("vercel.json still has its ten entries, unchanged", () => {
    const crons = (JSON.parse(readFileSync(resolve(__dirname, "../../../vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] }).crons;
    expect(crons.map((c) => `${c.schedule} ${c.path}`)).toEqual([
      "20 7 * * * /api/inventory/check-stock-levels?slot=utc7", "20 8 * * * /api/inventory/check-stock-levels?slot=utc8",
      "40 7 * * * /api/cron/shipstation-sync?slot=utc7", "40 8 * * * /api/cron/shipstation-sync?slot=utc8",
      "59 7 28-31 * * /api/forms/monthly-cleaning/auto-submit",
      "5 7 * * * /api/cron/sop-review-reminders?slot=utc7", "5 8 * * * /api/cron/sop-review-reminders?slot=utc8",
      "0 7 * * * /api/cron/task-generator?slot=utc7", "0 8 * * * /api/cron/task-generator?slot=utc8",
      "10 8 1-3 * * /api/cron/monthly-cleaning-624-auto-submit",
    ]);
  });
  it("what was not to be touched carries no trace of the run log", () => {
    for (const file of ["lib/shipstationSync.ts", "lib/task-generator.ts", "lib/calendar-generator.ts", "lib/task-completion.ts", "lib/task-escalation.ts", "app/api/forms/monthly-cleaning/auto-submit/route.ts"]) {
      expect(readFileSync(resolve(__dirname, "../..", file), "utf8"), file).not.toMatch(/cron-runs|cronRun|oncePerPacificDate|withHeartbeat/);
    }
    // ShipStation's route: the sync call itself is as it was
    expect(readFileSync(resolve(__dirname, "../../app/api/cron/shipstation-sync/route.ts"), "utf8")).toContain("await runShipstationSync({ daysBack: 7 })");
  });
});

/**
 * The cron routes with the "once per Pacific date" rule and the run log. The jobs' own work is mocked;
 * what is tested is who gets in, when the work runs, how often, and what row each firing leaves.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({ drafts624: [] as unknown[] }));
vi.mock("@/lib/prisma", async () => {
  const { cronRunModel } = await import("../../../../lib/__tests__/helpers/cron-run-fake");
  return {
    prisma: {
      cronRun: cronRunModel,
      inventoryLot: { updateMany: vi.fn(async () => ({ count: 0 })) },
      material: { findMany: vi.fn(async () => [{ id: "m1" }, { id: "m2" }]) },
      taskRule: { findFirst: vi.fn(async () => ({ id: "rule-sop", facilityId: "fac-jb" })) },
      sopDocument: { findMany: vi.fn(async () => []) },
      monthlyClean624Record: { findMany: vi.fn(async () => db.drafts624) },
    },
  };
});
vi.mock("@/lib/task-generator", () => ({ generateInstances: vi.fn(), updateStatuses: vi.fn(), generateCalendarInstances: vi.fn() }));
vi.mock("@/lib/task-reminders", () => ({ sendReminders: vi.fn() }));
vi.mock("@/lib/task-escalation", () => ({ sendEscalations: vi.fn() }));
vi.mock("@/lib/batch-sheet-reconcile", () => ({ reconcileBatchSheetTasks: vi.fn() }));
vi.mock("@/lib/shipstationSync", () => ({ runShipstationSync: vi.fn() }));
vi.mock("@/lib/inventoryUtils", () => ({ checkMaterialStockLevel: vi.fn(async () => {}) }));
vi.mock("@/lib/task-completion", () => ({ completeRuleInstanceForSubmission: vi.fn() }));
vi.mock("@/lib/notify", () => ({ notifyUser: vi.fn() }));
vi.mock("@/lib/google-sheets-fetcher", () => ({ fetchSheetRows: vi.fn(async () => ({ rows: [] })), invalidateSheetCache: vi.fn() }));

import { cronLog, logOf, resetCronLog } from "../../../../lib/__tests__/helpers/cron-run-fake";
import { generateInstances, updateStatuses, generateCalendarInstances } from "@/lib/task-generator";
import { sendReminders } from "@/lib/task-reminders";
import { sendEscalations } from "@/lib/task-escalation";
import { reconcileBatchSheetTasks } from "@/lib/batch-sheet-reconcile";
import { runShipstationSync } from "@/lib/shipstationSync";
import { checkMaterialStockLevel } from "@/lib/inventoryUtils";
import { GET as TASKS } from "@/app/api/cron/task-generator/route";
import { GET as SOP } from "@/app/api/cron/sop-review-reminders/route";
import { GET as SHIPSTATION } from "@/app/api/cron/shipstation-sync/route";
import { GET as STOCK } from "@/app/api/inventory/check-stock-levels/route";
import { GET as MONTHLY_624 } from "@/app/api/cron/monthly-cleaning-624-auto-submit/route";

type MockFn = ReturnType<typeof vi.fn>;
const fn = (f: unknown) => f as MockFn;
const SECRET = "test-only-secret-value";
const AUTH = { authorization: `Bearer ${SECRET}` };
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const ROUTES: Record<string, { path: string; GET: (req: NextRequest) => Promise<Response> }> = {
  "task-generator": { path: "/api/cron/task-generator", GET: TASKS as never },
  "sop-review-reminders": { path: "/api/cron/sop-review-reminders", GET: SOP as never },
  "shipstation-sync": { path: "/api/cron/shipstation-sync", GET: SHIPSTATION as never },
  "check-stock-levels": { path: "/api/inventory/check-stock-levels", GET: STOCK as never },
  "monthly-cleaning-624-auto-submit": { path: "/api/cron/monthly-cleaning-624-auto-submit", GET: MONTHLY_624 as never },
};
const call = (job: string, slot = "utc8", headers: Record<string, string> = AUTH, extra = "") =>
  ROUTES[job].GET(new NextRequest(`http://localhost${ROUTES[job].path}?slot=${slot}${extra}`, { headers }));
const WORK = [updateStatuses, generateInstances, generateCalendarInstances, reconcileBatchSheetTasks, sendReminders, sendEscalations, runShipstationSync, checkMaterialStockLevel];

beforeEach(() => {
  vi.clearAllMocks();
  resetCronLog();
  db.drafts624 = [];
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("VERCEL_ENV", "production");
  at("2026-12-02T08:54:57Z"); // 12:54 AM Pacific on 12/02/2026
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  fn(updateStatuses).mockResolvedValue({ updated: 4 });
  fn(generateInstances).mockResolvedValue({ created: 1 });
  fn(generateCalendarInstances).mockResolvedValue({ totalCreated: 2, totalDeleted: 0, totalFlagged: 0, results: [] });
  fn(reconcileBatchSheetTasks).mockResolvedValue({ completed: [] });
  fn(sendReminders).mockResolvedValue({ dueSoon: 1, dueToday: 3, overdue: 0 });
  fn(sendEscalations).mockResolvedValue({ escalated: 0 });
  fn(runShipstationSync).mockResolvedValue({ status: "success", shipmentsFetched: 300, shipmentsNew: 12 });
});
afterEach(() => vi.unstubAllEnvs());

describe("the secret check is unchanged", () => {
  it.each(Object.keys(ROUTES))("%s: 401 without the secret, with a wrong one, or with only Vercel's header — no work, no row", async (job) => {
    for (const headers of [{}, { authorization: "Bearer wrong" }, { authorization: SECRET }, { "x-vercel-cron": "1" }]) {
      const res = await call(job, "utc8", headers as Record<string, string>);
      expect(res.status, JSON.stringify(headers)).toBe(401);
    }
    for (const f of WORK) expect(fn(f)).not.toHaveBeenCalled();
    expect(cronLog.rows).toHaveLength(0);
  });
  it("with CRON_SECRET unset nothing is authorized, and nothing is logged", async () => {
    vi.stubEnv("CRON_SECRET", "");
    for (const job of Object.keys(ROUTES)) expect((await call(job)).status, job).toBe(401);
    expect(cronLog.rows).toHaveLength(0);
  });
});

describe("the task job: status promotion, generation and notifications exactly once per Pacific date", () => {
  it("winter: the 11 PM entry is skipped (that day already ran), the 12:54 AM entry runs; a third call the same date does nothing", async () => {
    at("2026-12-01T08:54:57Z"); await call("task-generator", "utc8");
    vi.clearAllMocks();
    at("2026-12-02T07:54:57Z");
    const early = await call("task-generator", "utc7");
    expect(await early.json()).toEqual({ skipped: true, reason: "already ran for 2026-12-01", pacificDate: "2026-12-01" });
    for (const f of [updateStatuses, generateInstances, generateCalendarInstances, sendReminders, sendEscalations, reconcileBatchSheetTasks]) expect(fn(f)).not.toHaveBeenCalled();
    at("2026-12-02T08:54:57Z");
    const res = await call("task-generator", "utc8");
    expect(await res.json()).toMatchObject({ ok: true, statusUpdates: 4, recurring: { created: 1 }, reminders: { dueSoon: 1, dueToday: 3 } });
    at("2026-12-02T08:55:30Z");
    await call("task-generator", "utc8");
    for (const f of [updateStatuses, generateInstances, generateCalendarInstances, sendReminders, sendEscalations, reconcileBatchSheetTasks]) expect(fn(f)).toHaveBeenCalledTimes(1);
    expect(logOf("task-generator")).toEqual(["2026-12-01 ok utc8", "2026-12-01 skipped utc7", "2026-12-02 ok utc8", "2026-12-02 skipped utc8"]);
  });

  it("summer: the 07:xx entry runs at 12:54 AM daylight time, the 08:xx entry is skipped", async () => {
    at("2027-07-15T07:54:57Z");
    expect(await (await call("task-generator", "utc7")).json()).toMatchObject({ ok: true });
    at("2027-07-15T08:54:57Z");
    expect(await (await call("task-generator", "utc8")).json()).toMatchObject({ skipped: true, pacificDate: "2027-07-15" });
    expect(fn(updateStatuses)).toHaveBeenCalledTimes(1);
    expect(fn(sendReminders)).toHaveBeenCalledTimes(1);
  });

  it("the row of a run holds the job's own summary: what it promoted, created and sent, even when that is nothing", async () => {
    fn(updateStatuses).mockResolvedValue({ updated: 0 });
    fn(generateInstances).mockResolvedValue({ created: 0 });
    fn(generateCalendarInstances).mockResolvedValue({ totalCreated: 0, totalDeleted: 0, totalFlagged: 0, results: [] });
    fn(sendReminders).mockResolvedValue({ dueSoon: 0, dueToday: 0, overdue: 0 });
    await call("task-generator", "utc8");
    expect(cronLog.rows).toHaveLength(1);
    expect(cronLog.rows[0]).toMatchObject({
      job: "task-generator", slot: "utc8", outcome: "ok",
      summary: { ok: true, statusUpdates: 0, recurring: { created: 0 }, calendar: { totalCreated: 0 }, batchSheetsLinked: 0, reminders: { dueSoon: 0, dueToday: 0, overdue: 0 }, escalations: { escalated: 0 }, errors: [] },
    });
  });

  it("a night where a part failed is retried by the other entry, from the top, in the same order", async () => {
    fn(generateCalendarInstances).mockRejectedValueOnce(new Error("sheet fetch failed"));
    at("2027-07-15T07:54:57Z");
    expect((await call("task-generator", "utc7")).status).toBe(207);
    at("2027-07-15T08:54:57Z");
    expect((await call("task-generator", "utc8")).status).toBe(200);
    expect(logOf("task-generator")).toEqual(["2027-07-15 failed utc7", "2027-07-15 ok utc8"]);
    expect(fn(updateStatuses)).toHaveBeenCalledTimes(2);
    const order = [updateStatuses, generateInstances, generateCalendarInstances, reconcileBatchSheetTasks, sendReminders, sendEscalations].map((f) => fn(f).mock.invocationCallOrder[1]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("a dry run writes nothing: it neither claims the date nor leaves a row, and a real run can follow", async () => {
    await call("task-generator", "utc8", AUTH, "&dryRun=true");
    expect(fn(updateStatuses)).not.toHaveBeenCalled();
    expect(cronLog.rows).toHaveLength(0);
    expect(await (await call("task-generator", "utc8")).json()).toMatchObject({ ok: true, dryRun: false });
  });

  it("outside production nothing is written and no row is left", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await call("task-generator")).status).toBe(403);
    expect(await (await call("sop-review-reminders")).json()).toEqual({ skipped: true, reason: "not production" });
    expect(cronLog.rows).toHaveLength(0);
  });

  it("if the run log is down the job still does all of its work", async () => {
    cronLog.failAll = true;
    expect(await (await call("task-generator", "utc8")).json()).toMatchObject({ ok: true, statusUpdates: 4 });
    for (const f of [updateStatuses, generateInstances, generateCalendarInstances, sendReminders, sendEscalations]) expect(fn(f)).toHaveBeenCalledTimes(1);
  });
});

describe("the other gated jobs", () => {
  it("ShipStation: only the gate changed — the sync is called as before (7 days back), once per Pacific date, at the times seen in production", async () => {
    at("2026-12-02T08:01:59Z");
    const first = await call("shipstation-sync", "utc7");
    expect([first.status, await first.json()]).toEqual([200, { status: "success", shipmentsFetched: 300, shipmentsNew: 12 }]);
    expect(fn(runShipstationSync)).toHaveBeenCalledWith({ daysBack: 7 });
    at("2026-12-02T08:59:06Z");
    expect(await (await call("shipstation-sync", "utc8")).json()).toMatchObject({ skipped: true });
    expect(fn(runShipstationSync)).toHaveBeenCalledTimes(1);
    expect(cronLog.rows[0]).toMatchObject({ outcome: "ok", slot: "utc7", summary: { status: "success", shipmentsFetched: 300, shipmentsNew: 12 } });
  });

  it("ShipStation in summer: 08:01:59 UTC is 1:01 AM Pacific — it runs (the hour gate would have skipped it every night)", async () => {
    at("2027-03-15T08:01:59Z");
    expect((await call("shipstation-sync", "utc7")).status).toBe(200);
    at("2027-03-15T08:59:06Z");
    expect(await (await call("shipstation-sync", "utc8")).json()).toMatchObject({ skipped: true });
    expect(fn(runShipstationSync)).toHaveBeenCalledTimes(1);
  });

  it("a ShipStation sync that reports an error answers 500 as before, is logged as failed, and is retried by the other entry", async () => {
    fn(runShipstationSync).mockResolvedValueOnce({ status: "error", errorMessage: "ShipStation API 503" });
    at("2026-12-02T08:01:59Z");
    expect((await call("shipstation-sync", "utc7")).status).toBe(500);
    at("2026-12-02T08:59:06Z");
    expect((await call("shipstation-sync", "utc8")).status).toBe(200);
    expect(logOf("shipstation-sync")).toEqual(["2026-12-02 failed utc7", "2026-12-02 ok utc8"]);
  });

  it("stock levels: checks every material once per Pacific date and says how many, even when nothing changed", async () => {
    expect(await (await call("check-stock-levels", "utc7")).json()).toEqual({ checked: 2, ok: true });
    expect(await (await call("check-stock-levels", "utc8")).json()).toMatchObject({ skipped: true });
    expect(fn(checkMaterialStockLevel)).toHaveBeenCalledTimes(2);
    expect(cronLog.rows[0]).toMatchObject({ job: "check-stock-levels", outcome: "ok", summary: { checked: 2, ok: true } });
  });

  it("SOP review reminders: a night with nothing due still leaves an 'ok' row with its counts", async () => {
    expect(await (await call("sop-review-reminders", "utc7")).json()).toMatchObject({ checked: 0, instancesCreated: 0, notificationsSent: 0 });
    expect(await (await call("sop-review-reminders", "utc8")).json()).toMatchObject({ skipped: true });
    expect(cronLog.rows[0]).toMatchObject({ job: "sop-review-reminders", outcome: "ok", summary: { dryRun: false, checked: 0, instancesCreated: 0, notificationsSent: 0 } });
  });
});

describe("the 624 monthly auto-submit: heartbeat only", () => {
  it("runs exactly as before on every call (no claim), and each call leaves a row", async () => {
    at("2027-01-01T08:25:00Z"); // 12:25 AM Pacific on the 1st
    const res = await call("monthly-cleaning-624-auto-submit", "none");
    expect(await res.json()).toEqual({ success: true, currentMonth: "2027-01", processed: [] });
    expect(cronLog.rows).toHaveLength(1);
    expect(cronLog.rows[0]).toMatchObject({ job: "monthly-cleaning-624-auto-submit", outcome: "ok", summary: { success: true, currentMonth: "2027-01", processed: [] } });
    // days 2 and 3: it is called again, runs again (it finds nothing left to do) and leaves its row
    at("2027-01-02T08:25:00Z");
    await call("monthly-cleaning-624-auto-submit", "none");
    expect(logOf("monthly-cleaning-624-auto-submit")).toEqual(["2027-01-01 ok none", "2027-01-02 ok none"]);
  });
  it("a draft that was never started is still reported as skipped by the job itself: its logic is untouched", async () => {
    db.drafts624 = [{ id: "d1", month: "2026-12", lines: [{ key: "a", state: "UNTOUCHED" }] }];
    at("2027-01-01T08:25:00Z");
    expect(await (await call("monthly-cleaning-624-auto-submit", "none")).json()).toEqual({ success: true, currentMonth: "2027-01", processed: [{ month: "2026-12", action: "skipped_not_started", completedInstanceId: null }] });
  });
});

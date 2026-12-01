/**
 * Work order tasks are open from the day they are created until their due date (window mode FROM_CREATION).
 * Real routes and server code over the in-memory database (the one the other work order tests use):
 * the order is opened through POST /api/work-orders, and what the calendar and My Tasks would show is read
 * from GET /api/task-instances/range and MyTasksBlock. Nothing here reaches a real database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { NextRequest } from "next/server";

vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../app/api/quality/__tests__/memdb"); return { prisma: makePrisma() }; });
vi.mock("@vercel/blob", () => ({ get: vi.fn(), del: vi.fn(), put: vi.fn() }));
vi.mock("@vercel/blob/client", () => ({ handleUpload: vi.fn() }));
vi.mock("@/lib/google-sheets-fetcher", () => ({ fetchSheetRows: vi.fn(async () => ({ rows: [] })), invalidateSheetCache: vi.fn() }));

import { getServerSession } from "next-auth";
import { resetDb, seed, table } from "../../app/api/quality/__tests__/memdb";
import { POST as CREATE } from "@/app/api/work-orders/route";
import { POST as ASSIGN } from "@/app/api/work-orders/[id]/assign/route";
import { POST as START } from "@/app/api/work-orders/[id]/start/route";
import { POST as COMPLETE } from "@/app/api/work-orders/[id]/complete/route";
import { PATCH as EDIT } from "@/app/api/work-orders/[id]/request/route";
import { GET as RANGE } from "@/app/api/task-instances/range/route";
import { POST as NEW_RULE } from "@/app/api/task-rules/route";
import { PATCH as EDIT_RULE } from "@/app/api/task-rules/[id]/route";
import { MyTasksBlock } from "@/components/tasks/MyTasksBlock";
import { updateStatuses } from "@/lib/task-generator";
import { isOpenForCompletion } from "@/lib/task-completion";
import { computeWindowStart, isInWindow, SYSTEM_ONLY_WINDOW_MODES, WINDOW_MODE_FROM_CREATION, WINDOW_MODE_LABELS } from "@/lib/window-tasks";
import { chipDayOf, linesForDay, MAX_LINES_PER_DAY } from "@/lib/calendar-window";
import { WORK_ORDER_WINDOW_MODE } from "@/lib/work-orders";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const USERS: Json = {
  carlos: { name: "Carlos Gomory", role: "ADMIN" }, hugo: { name: "Hugo Ayala", role: "SUPERVISOR" }, ivan: { name: "Ivan Diaz", role: "SUPERVISOR" },
  emma: { name: "Emma Requester", role: "EMPLOYEE" }, eric: { name: "Eric Assignee", role: "EMPLOYEE" }, eve: { name: "Eve Unrelated", role: "EMPLOYEE" },
};
const as = (id: string) => session.mockResolvedValue({ user: { id, role: USERS[id].role, name: USERS[id].name, email: `${id}@example.com` } });
const req = (method: string, body?: unknown, url = "http://localhost/api/work-orders") => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const call = async (r: Promise<Response>): Promise<[number, Json]> => { const res = await r; return [res.status, await res.json()]; };
const ctx = (id: string) => ({ params: { id } });
const wo = (id: string) => table("workOrder").find((r) => r.id === id)!;
const taskOf = (id: string) => table("ruleInstance").find((r) => r.id === wo(id).taskInstanceId)!;
const day = (d: Date) => d.toISOString().slice(0, 10);

const REQUEST = { facility: "624", requestType: "machinery_equipment", equipmentId: "other", equipmentName: "Mixer 2", problem: "The belt slips under load.", priority: "medium", assigneeId: "eric" };
async function open(over: Json = {}, by = "emma") { as(by); const [status, body] = await call(CREATE(req("POST", { ...REQUEST, ...over }))); expect(status, JSON.stringify(body)).toBe(201); return body as { id: string; reference: string; dueDate: string }; }
const STEP2 = { startDate: "2026-11-25", startTime: "08:00", stopTime: "09:30", repairedByKind: "internal", repairedByUserId: "eric", toolsAccounted: true, workDescription: "Replaced the belt.", completedDate: "2026-11-25", signatureName: "Eric Assignee" };
async function finish(id: string, by = "eric") {
  as(by);
  expect((await call(START(req("POST", {}), ctx(id))))[0]).toBe(200);
  const [status, body] = await call(COMPLETE(req("POST", { ...STEP2, expectedUpdatedAt: wo(id).updatedAt.toISOString() }), ctx(id)));
  expect(status, JSON.stringify(body)).toBe(200);
}
const edit = (id: string, body: Json) => { as("carlos"); return call(EDIT(req("PATCH", { expectedRequestUpdatedAt: wo(id).requestUpdatedAt.toISOString(), ...body }), ctx(id))); };

/** What the calendar receives for a range, by task id. */
async function calendar(who: string, from: string, to: string) {
  as(who);
  const res = await RANGE(new NextRequest(`http://localhost/api/task-instances/range?from=${from}&to=${to}`));
  expect(res.status).toBe(200);
  return (await res.json()) as Json[];
}
const calendarTask = async (who: string, from: string, to: string, taskId: string) => (await calendar(who, from, to)).find((t) => t.id === taskId) ?? null;
/** The days (of the ones given) the task's line passes through on the calendar. */
const lineDays = (t: Json, days: string[]) => days.filter((d) => linesForDay([t as never], d).length === 1);
const DAYS = (from: string, n: number) => Array.from({ length: n }, (_, i) => { const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
/** My Tasks: the ids in the main list ("today and the next days") and in the "Open now" section. */
async function myTasks(who: string) {
  as(who);
  const p = ((await MyTasksBlock()) as unknown as { props: Json }).props;
  return { today: p.today as string, list: (p.instances as Json[]).map((t) => t.id), openNow: (p.windowInstances as Json[]).map((t) => t.id), openNowRows: p.windowInstances as Json[], calendar: p.calendarInstances as Json[] };
}

beforeEach(() => {
  vi.clearAllMocks();
  at("2026-11-25T18:00:00Z"); // Wednesday November 25, 2026, 10:00 AM Pacific
  resetDb();
  seed("user", Object.entries(USERS).map(([id, u], i) => ({ id, ...u, active: true, createdAt: new Date(Date.UTC(2026, 0, 1 + i)) })));
  seed("facility", [{ id: "fac-jb", name: "Julian Bakery" }, { id: "fac-624", name: "624" }]);
  seed("taskRule", [
    { id: "rule-preop", title: "Pre-Op Inspection — 624", facilityId: "fac-624", ownerId: "ivan", triggerType: "PRODUCTION_DAY", formKey: "preop_624", windowMode: "NONE", recurrenceStart: new Date("2026-11-12T00:00:00Z"), sortOrder: 40 },
    { id: "rule-month", title: "Monthly Cleaning — 624", facilityId: "fac-624", ownerId: "hugo", triggerType: "RECURRING", recurrenceUnit: "month", formKey: "monthly_cleaning_624", windowMode: "PERIOD_START", recurrenceStart: new Date("2026-11-01T00:00:00Z"), sortOrder: 80 },
  ]);
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

describe("computeWindowStart, FROM_CREATION", () => {
  const rule = { windowMode: "FROM_CREATION", windowDaysBefore: null, recurrenceUnit: null };
  it("opens on the creation date when that is before the due date", () => {
    expect(computeWindowStart(rule, "2026-12-02", "2026-11-25")).toBe("2026-11-25");
    expect(computeWindowStart(rule, "2026-12-25", "2026-11-25")).toBe("2026-11-25");
    expect(computeWindowStart(rule, "2026-11-26", "2026-11-25")).toBe("2026-11-25");
  });
  it("no window when created on the due date (High), after it, or when no creation date is given", () => {
    expect(computeWindowStart(rule, "2026-11-25", "2026-11-25")).toBeNull();
    expect(computeWindowStart(rule, "2026-11-25", "2026-11-27")).toBeNull();
    expect(computeWindowStart(rule, "2026-12-02")).toBeNull();
    expect(computeWindowStart(rule, "2026-12-02", null)).toBeNull();
    expect(computeWindowStart(rule, "2026-12-02", "")).toBeNull();
  });
  it("the other modes never read the creation date: the same answer with and without it", () => {
    const specs = [
      { windowMode: "NONE", windowDaysBefore: null, recurrenceUnit: "week" }, { windowMode: "", windowDaysBefore: 7, recurrenceUnit: "month" },
      { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "week" }, { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "half_month" },
      { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "month" }, { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "day" },
      { windowMode: "DAYS_BEFORE", windowDaysBefore: 4, recurrenceUnit: "month" }, { windowMode: "DAYS_BEFORE", windowDaysBefore: 0, recurrenceUnit: null }, { windowMode: "DAYS_BEFORE", windowDaysBefore: null, recurrenceUnit: null },
    ];
    for (const spec of specs) for (const due of ["2026-11-30", "2026-12-03", "2026-12-16", "2026-12-31", "2028-02-29"]) for (const created of ["2026-01-01", "2026-12-01", due, "2030-01-01", "", null]) {
      expect(computeWindowStart(spec, due, created), JSON.stringify([spec, due, created])).toBe(computeWindowStart(spec, due));
    }
  });
  it("the mode has a readable name, and is marked as system-only", () => {
    expect(WINDOW_MODE_FROM_CREATION).toBe("FROM_CREATION");
    expect(WORK_ORDER_WINDOW_MODE).toBe(WINDOW_MODE_FROM_CREATION);
    expect(SYSTEM_ONLY_WINDOW_MODES).toEqual(["FROM_CREATION"]);
    expect(WINDOW_MODE_LABELS.FROM_CREATION).toBe("Open: from creation date");
  });
});

describe("the system rule", () => {
  it("is created with FROM_CREATION, for both facilities", async () => {
    await open();
    await open({ facility: "Julian Bakery", equipmentName: "Proofer" });
    expect(table("taskRule").filter((r) => r.formKey === "work_order").map((r) => [r.title, r.windowMode])).toEqual([
      ["Maintenance work order — 624", "FROM_CREATION"], ["Maintenance work order", "FROM_CREATION"],
    ]);
  });
});

describe("a Medium work order (due 7 days later)", () => {
  it("is in the assignee's 'Open now' from the day it is opened until the day before it is due, then in the main list", async () => {
    const { id, dueDate } = await open();
    const taskId = taskOf(id).id;
    expect(dueDate).toBe("2026-12-02");
    for (const [now, today] of [["2026-11-25T18:00:00Z", "2026-11-25"], ["2026-11-28T18:00:00Z", "2026-11-28"], ["2026-12-01T18:00:00Z", "2026-12-01"]]) {
      at(now); await updateStatuses();
      const mine = await myTasks("eric");
      expect([mine.today, mine.openNow, mine.list], now).toEqual([today, [taskId], []]);
      expect(mine.openNowRows[0]).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-02", status: "UPCOMING" });
    }
    at("2026-12-02T18:00:00Z"); await updateStatuses(); // the due date: an ordinary task due today
    const dueDay = await myTasks("eric");
    expect([dueDay.openNow, dueDay.list]).toEqual([[], [taskId]]);
    expect(taskOf(id).status).toBe("DUE_TODAY");
  });
  it("only the assignee (and an admin) sees it: not the requester, not anyone else", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    expect((await myTasks("emma")).openNow).toEqual([]);
    expect((await myTasks("eve")).openNow).toEqual([]);
    expect((await myTasks("hugo")).openNow).toEqual([]);
    expect((await myTasks("carlos")).openNow).toEqual([taskId]);
    expect(await calendarTask("emma", "2026-11-23", "2026-11-29", taskId)).toBeNull();
    expect(await calendarTask("carlos", "2026-11-23", "2026-11-29", taskId)).not.toBeNull();
  });
  it("calendar: a band from the creation day to the day before the due date, the chip on the due date", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    // the week it was opened in: the task is due after this week, and is sent because its window reaches into it
    const thisWeek = (await calendarTask("eric", "2026-11-23", "2026-11-29", taskId))!;
    expect(thisWeek).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-02", status: "UPCOMING" });
    expect(lineDays(thisWeek, DAYS("2026-11-23", 7))).toEqual(["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
    const dueWeek = (await calendarTask("eric", "2026-11-30", "2026-12-06", taskId))!;
    expect(lineDays(dueWeek, DAYS("2026-11-30", 7))).toEqual(["2026-11-30", "2026-12-01"]);
    expect(chipDayOf(dueWeek as never)).toBe("2026-12-02");
    // a week before it existed, and a week after it is due: not sent
    expect(await calendarTask("eric", "2026-11-16", "2026-11-22", taskId)).toBeNull();
    expect(await calendarTask("eric", "2026-12-07", "2026-12-13", taskId)).toBeNull();
    // My Tasks' own first load of the calendar carries the same band
    expect((await myTasks("eric")).calendar.find((t) => t.id === taskId)).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-02" });
  });
});

describe("a Low work order (due 30 days later)", () => {
  it("is in 'Open now' and on the calendar for the whole 30 days (before, it was invisible until 7 days before the due date)", async () => {
    const { id, dueDate } = await open({ priority: "low" });
    const taskId = taskOf(id).id;
    expect(dueDate).toBe("2026-12-25");
    for (const now of ["2026-11-25T18:00:00Z", "2026-12-10T18:00:00Z", "2026-12-24T18:00:00Z"]) {
      at(now); await updateStatuses();
      expect((await myTasks("eric")).openNow, now).toEqual([taskId]);
    }
    const midWeek = (await calendarTask("eric", "2026-12-07", "2026-12-13", taskId))!;
    expect(midWeek).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-25" });
    expect(lineDays(midWeek, DAYS("2026-12-07", 7))).toHaveLength(7);
    const december = (await calendarTask("eric", "2026-12-01", "2026-12-31", taskId))!;
    expect(lineDays(december, DAYS("2026-12-01", 31))).toEqual(DAYS("2026-12-01", 24)); // through 12/24; the chip is on 12/25
  });
});

describe("a High work order (due the day it is opened)", () => {
  it("has no window: no band, not in 'Open now', in the main list as due today — exactly as before", async () => {
    const { id, dueDate } = await open({ priority: "high" });
    const task = taskOf(id);
    expect(dueDate).toBe("2026-11-25");
    const mine = await myTasks("eric");
    expect([mine.openNow, mine.list]).toEqual([[], [task.id]]);
    const onCalendar = (await calendarTask("eric", "2026-11-23", "2026-11-29", task.id))!;
    expect(onCalendar).toMatchObject({ windowStart: null, dueDate: "2026-11-25" });
    expect(lineDays(onCalendar, DAYS("2026-11-23", 7))).toEqual([]);
    expect(chipDayOf(onCalendar as never)).toBe("2026-11-25");
    // not done: overdue the next day, still without a band
    at("2026-11-26T18:00:00Z"); await updateStatuses();
    expect(taskOf(id).status).toBe("OVERDUE");
    const next = await myTasks("eric");
    expect([next.openNow, next.list]).toEqual([[], [task.id]]);
    expect((await calendarTask("eric", "2026-11-23", "2026-11-29", task.id))!.windowStart).toBeNull();
  });
});

describe("done early and done late", () => {
  it("done early: it leaves 'Open now' and does not come back; the calendar keeps a done line over its window and shows it on the day it was done", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    at("2026-11-27T18:00:00Z"); await updateStatuses();
    await finish(id);
    expect(taskOf(id).status).toBe("DONE");
    const sameDay = await myTasks("eric");
    expect(sameDay.openNow).toEqual([]);
    expect(sameDay.list).toEqual([taskId]); // done today: the ordinary "done today" row every task gets
    for (const now of ["2026-11-28T18:00:00Z", "2026-12-02T18:00:00Z", "2026-12-03T18:00:00Z"]) {
      at(now); await updateStatuses();
      const later = await myTasks("eric");
      expect([later.openNow, later.list], now).toEqual([[], []]);
    }
    const doneWeek = (await calendarTask("eric", "2026-11-23", "2026-11-29", taskId))!;
    expect(doneWeek).toMatchObject({ status: "DONE", windowStart: "2026-11-25", dueDate: "2026-12-02" });
    expect(chipDayOf(doneWeek as never)).toBe("2026-11-27");
    expect(lineDays(doneWeek, DAYS("2026-11-23", 7))).toEqual(["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
    const dueWeek = (await calendarTask("eric", "2026-11-30", "2026-12-06", taskId))!;
    expect(lineDays(dueWeek, DAYS("2026-11-30", 7))).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
  });
  it("done late: overdue is judged by the due date; once done, the line ends on the due date and the task shows on the day it was done", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    at("2026-12-04T18:00:00Z"); await updateStatuses();
    expect(taskOf(id).status).toBe("OVERDUE");
    await finish(id);
    expect(taskOf(id)).toMatchObject({ status: "DONE" });
    const week = (await calendarTask("eric", "2026-11-30", "2026-12-06", taskId))!;
    expect(week).toMatchObject({ status: "DONE", windowStart: "2026-11-25", dueDate: "2026-12-02" });
    expect(lineDays(week, DAYS("2026-11-30", 7))).toEqual(["2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(chipDayOf(week as never)).toBe("2026-12-04");
    at("2026-12-05T18:00:00Z");
    const later = await myTasks("eric");
    expect([later.openNow, later.list]).toEqual([[], []]);
  });
});

describe("overdue", () => {
  it("after the due date the task is overdue in the main list, not in 'Open now'; the band stops the day before the due date", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    at("2026-12-03T18:00:00Z"); await updateStatuses();
    expect(taskOf(id).status).toBe("OVERDUE");
    const mine = await myTasks("eric");
    expect([mine.openNow, mine.list]).toEqual([[], [taskId]]);
    const week = (await calendarTask("eric", "2026-11-30", "2026-12-06", taskId))!;
    expect(week).toMatchObject({ status: "OVERDUE", windowStart: "2026-11-25", dueDate: "2026-12-02" });
    expect(lineDays(week, DAYS("2026-11-30", 7))).toEqual(["2026-11-30", "2026-12-01"]);
    expect(chipDayOf(week as never)).toBe("2026-12-02");
    expect(isInWindow(week.windowStart, week.dueDate, "2026-12-03")).toBe(false);
  });
});

describe("several open at once", () => {
  it("each has its own window; all are listed, and a day can carry more lines than the calendar's cap of 5 (the rest go to '+n', as for other window tasks)", async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 4; i++) ids.push(taskOf((await open({ equipmentName: `Machine ${i}` })).id).id);
    at("2026-11-27T18:00:00Z");
    for (let i = 5; i <= 7; i++) ids.push(taskOf((await open({ equipmentName: `Machine ${i}`, priority: "low" })).id).id);
    const mine = await myTasks("eric");
    expect([...mine.openNow].sort()).toEqual([...ids].sort());
    expect(mine.openNowRows.map((t) => [t.windowStart, t.dueDate]).sort()).toEqual([
      ...Array(4).fill(["2026-11-25", "2026-12-02"]), ...Array(3).fill(["2026-11-27", "2026-12-27"]),
    ]);
    const week = (await calendar("eric", "2026-11-23", "2026-11-29")).filter((t) => ids.includes(t.id));
    expect(week).toHaveLength(7);
    expect(linesForDay(week as never[], "2026-11-26")).toHaveLength(4);
    expect(linesForDay(week as never[], "2026-11-28")).toHaveLength(7);
    expect(MAX_LINES_PER_DAY).toBe(5);
  });
});

describe("reassigned", () => {
  it("the same task moves to the new assignee and keeps the creation date as its window start", async () => {
    const { id } = await open();
    const before = taskOf(id);
    at("2026-11-27T18:00:00Z");
    as("carlos");
    expect((await call(ASSIGN(req("POST", { assigneeId: "eve", expectedUpdatedAt: wo(id).updatedAt.toISOString() }), ctx(id))))[0]).toBe(200);
    const after = taskOf(id);
    expect([after.id, after.ownerUserId, after.createdAt.toISOString()]).toEqual([before.id, "eve", "2026-11-25T18:00:00.000Z"]);
    expect(table("ruleInstance")).toHaveLength(1);
    expect((await myTasks("eric")).openNow).toEqual([]);
    const eve = await myTasks("eve");
    expect(eve.openNow).toEqual([after.id]);
    expect(eve.openNowRows[0]).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-02" });
    expect(await calendarTask("eric", "2026-11-23", "2026-11-29", after.id)).toBeNull();
    expect(await calendarTask("eve", "2026-11-23", "2026-11-29", after.id)).toMatchObject({ windowStart: "2026-11-25" });
  });
});

describe("priority changed", () => {
  it("Medium → Low: the same task, a later due date, the window still starts on the creation date", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    at("2026-11-27T18:00:00Z");
    expect((await edit(id, { priority: "low", reason: "Parts are on order" }))[0]).toBe(200);
    expect([taskOf(id).id, day(taskOf(id).dueDate), table("ruleInstance").length]).toEqual([taskId, "2026-12-25", 1]);
    expect((await myTasks("eric")).openNowRows[0]).toMatchObject({ id: taskId, windowStart: "2026-11-25", dueDate: "2026-12-25" });
  });
  it("Medium → High two days later: due that day, so it moves from 'Open now' to the main list; the band covers only the days it was already open", async () => {
    const { id } = await open();
    const taskId = taskOf(id).id;
    at("2026-11-27T18:00:00Z");
    expect((await edit(id, { priority: "high", reason: "The line is down" }))[0]).toBe(200);
    expect([taskOf(id).id, day(taskOf(id).dueDate)]).toEqual([taskId, "2026-11-27"]);
    const mine = await myTasks("eric");
    expect([mine.openNow, mine.list]).toEqual([[], [taskId]]);
    const week = (await calendarTask("eric", "2026-11-23", "2026-11-29", taskId))!;
    expect(week).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-11-27" });
    expect(lineDays(week, DAYS("2026-11-23", 7))).toEqual(["2026-11-25", "2026-11-26"]);
  });
  it("High → Medium the same day: it gets a window from the creation date", async () => {
    const { id } = await open({ priority: "high" });
    const taskId = taskOf(id).id;
    expect((await myTasks("eric")).openNow).toEqual([]);
    expect((await edit(id, { priority: "medium", reason: "Not urgent after all" }))[0]).toBe(200);
    at("2026-11-26T18:00:00Z"); await updateStatuses();
    const mine = await myTasks("eric");
    expect(mine.openNow).toEqual([taskId]);
    expect(mine.openNowRows[0]).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-02" });
  });
});

describe("opened before midnight Pacific, viewed after it", () => {
  it("the window starts on the Pacific day it was opened, not the UTC day", async () => {
    at("2026-11-26T07:30:00Z"); // 11:30 PM on Wednesday 11/25 Pacific — already 11/26 in UTC
    const { id, dueDate } = await open();
    const taskId = taskOf(id).id;
    expect(dueDate).toBe("2026-12-02");
    const before = await myTasks("eric");
    expect([before.today, before.openNow]).toEqual(["2026-11-25", [taskId]]);
    expect(before.openNowRows[0].windowStart).toBe("2026-11-25");
    at("2026-11-26T08:30:00Z"); // 12:30 AM on Thursday 11/26 Pacific
    const after = await myTasks("eric");
    expect([after.today, after.openNow]).toEqual(["2026-11-26", [taskId]]);
    expect(after.openNowRows[0]).toMatchObject({ windowStart: "2026-11-25", dueDate: "2026-12-02" });
    const week = (await calendarTask("eric", "2026-11-23", "2026-11-29", taskId))!;
    expect(lineDays(week, DAYS("2026-11-23", 7))[0]).toBe("2026-11-25");
  });
  it("a High order opened at 11:30 PM Pacific is due that Pacific day and has no window, before and after midnight", async () => {
    at("2026-11-26T07:30:00Z");
    const { id, dueDate } = await open({ priority: "high" });
    const taskId = taskOf(id).id;
    expect(dueDate).toBe("2026-11-25");
    expect((await calendarTask("eric", "2026-11-23", "2026-11-29", taskId))!.windowStart).toBeNull();
    at("2026-11-26T08:30:00Z"); await updateStatuses();
    const mine = await myTasks("eric");
    expect([mine.openNow, mine.list, taskOf(id).status]).toEqual([[], [taskId], "OVERDUE"]);
    expect((await calendarTask("eric", "2026-11-23", "2026-11-29", taskId))!.windowStart).toBeNull();
  });
});

describe("what does not change", () => {
  it("a submission that names no task still cannot close a work order task early: the completion code sees no window, as before", async () => {
    const { id } = await open();
    const t = taskOf(id);
    const rule = table("taskRule").find((r) => r.id === t.ruleId)!;
    const candidate = { dueDate: t.dueDate, status: "UPCOMING", rule: { windowMode: rule.windowMode, windowDaysBefore: null, recurrenceUnit: null } };
    expect(isOpenForCompletion(candidate as never, "2026-11-26")).toBe(false);
    expect(isOpenForCompletion({ ...candidate, rule: { ...candidate.rule, windowMode: "NONE" } } as never, "2026-11-26")).toBe(false);
    expect(isOpenForCompletion(candidate as never, "2026-12-02")).toBe(true);
  });
  it("other rules' tasks next to a work order: a no-window task and a monthly window task are placed as they always were", async () => {
    seed("ruleInstance", [
      { id: "preop-1127", ruleId: "rule-preop", dueDate: new Date("2026-11-27T00:00:00Z"), status: "UPCOMING", ownerUserId: "eric", createdAt: new Date("2026-11-01T12:00:00Z") },
      { id: "month-1130", ruleId: "rule-month", dueDate: new Date("2026-11-30T00:00:00Z"), status: "UPCOMING", ownerUserId: "eric", createdAt: new Date("2026-11-20T12:00:00Z") },
    ]);
    const { id } = await open();
    const mine = await myTasks("eric");
    expect(mine.list).toEqual(["preop-1127"]);
    expect(mine.openNowRows.map((t) => [t.id, t.windowStart])).toEqual([["month-1130", "2026-11-01"], [taskOf(id).id, "2026-11-25"]]);
    const week = await calendar("eric", "2026-11-23", "2026-11-29");
    expect(week.find((t) => t.id === "preop-1127")!.windowStart).toBeNull();
    expect(week.find((t) => t.id === "month-1130")!.windowStart).toBe("2026-11-01"); // the 1st of the month, not the day the task was created
  });
});

describe("Task Rules: the mode cannot be chosen by hand", () => {
  const NEW = { title: "Mine", facilityId: "fac-624", ownerId: "carlos", triggerType: "ONE_OFF", recurrenceStart: "2026-12-01", formKey: "manual" };
  it("POST /api/task-rules refuses it (400) and creates nothing; the other modes are still accepted", async () => {
    as("carlos");
    const count = table("taskRule").length;
    const [status, body] = await call(NEW_RULE(req("POST", { ...NEW, windowMode: "FROM_CREATION" })));
    expect([status, body.error]).toEqual([400, "This window mode is set by the system on its own rules and cannot be chosen here."]);
    expect(table("taskRule")).toHaveLength(count);
    const ok = await NEW_RULE(req("POST", { ...NEW, windowMode: "DAYS_BEFORE", windowDaysBefore: 3 }));
    expect(ok.status).toBeLessThan(300);
    expect(table("taskRule")).toHaveLength(count + 1);
  });
  it("PATCH /api/task-rules/[id] refuses it for an ordinary rule (400, rule unchanged); other edits still work", async () => {
    as("carlos");
    const [status, body] = await call(EDIT_RULE(req("PATCH", { windowMode: "FROM_CREATION" }), ctx("rule-preop")));
    expect([status, body.error]).toEqual([400, "This window mode is set by the system on its own rules and cannot be chosen here."]);
    expect(table("taskRule").find((r) => r.id === "rule-preop")!.windowMode).toBe("NONE");
    expect((await EDIT_RULE(req("PATCH", { title: "Pre-Op Inspection — 624 (renamed)", windowMode: "FROM_CREATION" }), ctx("rule-preop"))).status).toBe(400);
    expect(table("taskRule").find((r) => r.id === "rule-preop")!.title).toBe("Pre-Op Inspection — 624");
    expect((await EDIT_RULE(req("PATCH", { title: "Pre-Op Inspection — 624 (renamed)" }), ctx("rule-preop"))).status).toBe(200);
  });
  it("the work order rule itself still cannot be edited at all (403), so its mode cannot be changed away either", async () => {
    await open();
    const rule = table("taskRule").find((r) => r.formKey === "work_order")!;
    as("carlos");
    expect((await EDIT_RULE(req("PATCH", { windowMode: "NONE" }), ctx(rule.id))).status).toBe(403);
    expect((await EDIT_RULE(req("PATCH", { windowMode: "FROM_CREATION" }), ctx(rule.id))).status).toBe(403);
    expect(table("taskRule").find((r) => r.id === rule.id)!.windowMode).toBe("FROM_CREATION");
  });
  it("the Task Rules page: the mode is not in the dropdown, and a rule that has it reads 'Open: from creation date'", () => {
    const page = readFileSync(resolve(__dirname, "../../app/(dashboard)/dashboard/admin/task-rules/TaskRulesClient.tsx"), "utf8");
    expect(page.match(/<option value="[A-Z_]+">/g)!.filter((o) => /NONE|PERIOD_START|DAYS_BEFORE|FROM_CREATION/.test(o))).toEqual(['<option value="NONE">', '<option value="PERIOD_START">', '<option value="DAYS_BEFORE">']);
    expect(page).not.toContain("FROM_CREATION");
    expect(page).toContain("WINDOW_MODE_LABELS[rule.windowMode] ?? rule.windowMode");
  });
});

/**
 * CHARACTERIZATION of how window tasks behave, recorded on the code as it was BEFORE work order tasks got
 * their own window (the FROM_CREATION mode). Nothing in this file knows about that mode. It runs every
 * existing kind of rule — weekly, twice a month, monthly, days-before, no window, one-off, production days
 * — through the three places that read a window:
 *
 *   1. computeWindowStart (src/lib/window-tasks.ts),
 *   2. the calendar's data (GET /api/task-instances/range),
 *   3. My Tasks and the calendar's first load (MyTasksBlock),
 *
 * and compares the exact results with the ones stored next to it (__snapshots__). The stored results were
 * written by the unchanged code. If a later change alters any of them, this file fails.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../app/api/quality/__tests__/memdb"); return { prisma: makePrisma() }; });

import { getServerSession } from "next-auth";
import { resetDb, seed } from "../../app/api/quality/__tests__/memdb";
import { GET as RANGE } from "@/app/api/task-instances/range/route";
import { MyTasksBlock } from "@/components/tasks/MyTasksBlock";
import { computeWindowStart, isInWindow, windowOverlapsRange } from "@/lib/window-tasks";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const USERS: Json = { carlos: { name: "Carlos Gomory", role: "ADMIN" }, hugo: { name: "Hugo Ayala", role: "SUPERVISOR" }, ivan: { name: "Ivan Torres", role: "SUPERVISOR" } };
const as = (id: string) => session.mockResolvedValue({ user: { id, role: USERS[id].role, name: USERS[id].name, email: `${id}@example.com` } });
const D = (day: string) => new Date(`${day}T00:00:00Z`);
const T = (iso: string) => new Date(iso);

/** Every kind of rule the app has today. */
const RULES: Json[] = [
  { id: "r-weekly", title: "Facilities Checklist", facilityId: "fac-624", ownerId: "hugo", triggerType: "RECURRING", recurrenceUnit: "week", formKey: "facilities_checklist_624", windowMode: "PERIOD_START", sortOrder: 110 },
  { id: "r-half", title: "Scales & Thermometer Verification", facilityId: "fac-624", ownerId: "hugo", triggerType: "RECURRING", recurrenceUnit: "half_month", formKey: "verification_624", windowMode: "PERIOD_START", sortOrder: 100 },
  { id: "r-month-624", title: "Monthly Cleaning — 624", facilityId: "fac-624", ownerId: "hugo", triggerType: "RECURRING", recurrenceUnit: "month", recurrenceEndOfMonth: true, formKey: "monthly_cleaning_624", windowMode: "PERIOD_START", sortOrder: 80 },
  { id: "r-month-jb", title: "Monthly Cleaning", facilityId: "fac-jb", ownerId: "ivan", triggerType: "RECURRING", recurrenceUnit: "month", recurrenceEndOfMonth: true, formKey: "monthly_cleaning", windowMode: "PERIOD_START", sortOrder: 90 },
  { id: "r-review", title: "Review customer incidents and CAPAs", facilityId: "fac-jb", ownerId: "carlos", triggerType: "RECURRING", recurrenceUnit: "month", recurrenceEndOfMonth: true, formKey: "quality_review", windowMode: "DAYS_BEFORE", windowDaysBefore: 4, sortOrder: 130 },
  { id: "r-daily", title: "Daily Cleaning", facilityId: "fac-jb", ownerId: "ivan", triggerType: "PRODUCTION_DAY", formKey: "daily_cleaning", windowMode: "NONE", sortOrder: 30 },
  { id: "r-preop-624", title: "Pre-Op Inspection — 624", facilityId: "fac-624", ownerId: "hugo", triggerType: "PRODUCTION_DAY", formKey: "preop_624", windowMode: "NONE", sortOrder: 40 },
  { id: "r-batch", title: "Batch Sheet - Julian Bakery", facilityId: "fac-jb", ownerId: "ivan", triggerType: "PRODUCTION_ANY", formKey: "batch_sheet", windowMode: "NONE", sortOrder: 20 },
  { id: "r-oneoff", title: "Send Samples to EMSL Analytical", facilityId: "fac-jb", ownerId: "carlos", triggerType: "ONE_OFF", formKey: null, windowMode: "NONE", sortOrder: 150 },
  { id: "r-odd", title: "Daily rule with a period window (not supported: no window)", facilityId: "fac-jb", ownerId: "ivan", triggerType: "RECURRING", recurrenceUnit: "day", formKey: "manual", windowMode: "PERIOD_START", sortOrder: 170 },
];

/** Tasks in every status, around "today" = Wednesday 12/02/2026 (the week is Mon 11/30 – Sun 12/06). */
const TASKS: Json[] = [
  // weekly (window opens on the Monday of the due week)
  { id: "weekly-1126-skipped", ruleId: "r-weekly", dueDate: D("2026-11-26"), status: "SKIPPED", skippedAt: T("2026-11-27T18:00:00Z"), skippedById: "carlos", skipReason: "Holiday week", ownerUserId: "hugo" },
  { id: "weekly-1203-done-early", ruleId: "r-weekly", dueDate: D("2026-12-03"), status: "DONE", doneAt: T("2026-12-01T21:23:00Z"), doneById: "hugo", ownerUserId: "hugo" },
  { id: "weekly-1210-upcoming", ruleId: "r-weekly", dueDate: D("2026-12-10"), status: "UPCOMING" },
  { id: "weekly-1217-upcoming", ruleId: "r-weekly", dueDate: D("2026-12-17"), status: "UPCOMING" },
  // twice a month (opens on the 1st or the 16th)
  { id: "half-1130-done", ruleId: "r-half", dueDate: D("2026-11-30"), status: "DONE", doneAt: T("2026-11-20T20:03:00Z"), doneById: "hugo", ownerUserId: "hugo" },
  { id: "half-1215-upcoming", ruleId: "r-half", dueDate: D("2026-12-15"), status: "UPCOMING" },
  { id: "half-1231-upcoming", ruleId: "r-half", dueDate: D("2026-12-31"), status: "UPCOMING" },
  // monthly, end of month (opens on the 1st)
  { id: "month624-1130-done-late", ruleId: "r-month-624", dueDate: D("2026-11-30"), status: "DONE", doneAt: T("2026-12-01T19:00:00Z"), doneById: "hugo", ownerUserId: "hugo", completedLate: true, daysLate: 1 },
  { id: "month624-1231-in-progress", ruleId: "r-month-624", dueDate: D("2026-12-31"), status: "IN_PROGRESS" },
  { id: "monthjb-1130-missed", ruleId: "r-month-jb", dueDate: D("2026-11-30"), status: "MISSED", missedReason: "Not done", ownerUserId: "ivan" },
  { id: "monthjb-1231-upcoming", ruleId: "r-month-jb", dueDate: D("2026-12-31"), status: "UPCOMING" },
  // 4 days before the due date
  { id: "review-1130-skipped", ruleId: "r-review", dueDate: D("2026-11-30"), status: "SKIPPED", skippedAt: T("2026-11-25T20:27:00Z"), skippedById: "carlos", skipReason: "Trial", ownerUserId: "carlos" },
  { id: "review-1231-upcoming", ruleId: "r-review", dueDate: D("2026-12-31"), status: "UPCOMING" },
  // production days, no window
  { id: "daily-1201-overdue", ruleId: "r-daily", dueDate: D("2026-12-01"), status: "OVERDUE" },
  { id: "daily-1202-due-today", ruleId: "r-daily", dueDate: D("2026-12-02"), status: "DUE_TODAY" },
  { id: "daily-1203-upcoming-reassigned", ruleId: "r-daily", dueDate: D("2026-12-03"), status: "UPCOMING", ownerUserId: "hugo" },
  { id: "daily-1208-upcoming", ruleId: "r-daily", dueDate: D("2026-12-08"), status: "UPCOMING" },
  { id: "daily-1209-upcoming-day-7", ruleId: "r-daily", dueDate: D("2026-12-09"), status: "UPCOMING" },
  { id: "daily-1210-upcoming-day-8", ruleId: "r-daily", dueDate: D("2026-12-10"), status: "UPCOMING" },
  { id: "daily-1202-stale-upcoming", ruleId: "r-preop-624", dueDate: D("2026-12-02"), status: "UPCOMING" },
  { id: "preop-1130-stale-upcoming-past", ruleId: "r-preop-624", dueDate: D("2026-11-30"), status: "UPCOMING" },
  { id: "preop-1207-upcoming", ruleId: "r-preop-624", dueDate: D("2026-12-07"), status: "UPCOMING" },
  // batch sheets
  { id: "batch-1201-done-yesterday", ruleId: "r-batch", dueDate: D("2026-12-01"), status: "DONE", label: "ProGranola - Chocolate (30 Bowls)", doneAt: T("2026-12-01T17:11:00Z"), doneById: "ivan", ownerUserId: "ivan", source: "SCHEDULE" },
  { id: "batch-1202-done-today", ruleId: "r-batch", dueDate: D("2026-12-02"), status: "DONE", label: "PreMix Powder - Egg Vanilla (5 Bowls)", doneAt: T("2026-12-02T13:43:00Z"), doneById: "ivan", ownerUserId: "ivan", source: "SCHEDULE" },
  { id: "batch-1202-in-progress", ruleId: "r-batch", dueDate: D("2026-12-02"), status: "IN_PROGRESS", label: "Pea Protein Bar - Dark Chocolate (3 Bowls)", source: "SCHEDULE" },
  { id: "batch-1204-in-progress-early", ruleId: "r-batch", dueDate: D("2026-12-04"), status: "IN_PROGRESS", label: "Organic Seed Crackers - Parmesan (4 Bowls)", source: "SCHEDULE" },
  { id: "batch-1215-upcoming-far", ruleId: "r-batch", dueDate: D("2026-12-15"), status: "UPCOMING", label: "Flatbread (3.5 Bowls)", source: "SCHEDULE" },
  // one-off, no form
  { id: "oneoff-1205-upcoming", ruleId: "r-oneoff", dueDate: D("2026-12-05"), status: "UPCOMING" },
  { id: "oneoff-1220-upcoming", ruleId: "r-oneoff", dueDate: D("2026-12-20"), status: "UPCOMING", label: "second" },
  // a period window on a daily rule: not supported, so no window
  { id: "odd-1204-upcoming", ruleId: "r-odd", dueDate: D("2026-12-04"), status: "UPCOMING" },
  { id: "odd-1220-upcoming", ruleId: "r-odd", dueDate: D("2026-12-20"), status: "UPCOMING" },
];

/** One line per task: everything about it that the screens use to place it. */
const line = (t: Json) => `${t.id} | due ${t.dueDate} | ${t.status} | window ${t.windowStart ?? "none"} | owner ${t.ownerUserId ?? `rule:${t.ownerId}`}${t.doneAt ? ` | done ${t.doneAt}` : ""}${t.progress ? ` | progress ${t.progress.done}/${t.progress.total}` : ""}`;
const range = async (who: string, from: string, to: string, extra = "") => {
  as(who);
  const res = await RANGE(new NextRequest(`http://localhost/api/task-instances/range?from=${from}&to=${to}${extra}`));
  return ((await res.json()) as Json[]).map(line);
};
async function myTasks(who: string) {
  as(who);
  const el = (await MyTasksBlock()) as unknown as { props: Json };
  const p = el.props;
  return {
    today: p.today, calendarWeekStart: p.calendarWeekStart,
    "Today and the next 7 days (instances)": p.instances.map(line),
    "Open this period (windowInstances)": p.windowInstances.map(line),
    "Calendar, first load (calendarInstances)": p.calendarInstances.map(line),
    "Skipped, admins only (skippedInstances)": p.skippedInstances.map(line),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-02T18:00:00Z")); // Wednesday December 2, 2026, 10:00 AM Pacific
  resetDb();
  seed("user", Object.entries(USERS).map(([id, u]) => ({ id, ...u, active: true })));
  seed("facility", [{ id: "fac-jb", name: "Julian Bakery" }, { id: "fac-624", name: "624" }]);
  seed("taskRule", RULES.map((r, i) => ({ recurrenceStart: D("2026-11-01"), ...r, createdAt: new Date(Date.UTC(2026, 10, 1 + i)) })));
  seed("ruleInstance", TASKS.map((t, i) => ({ ...t, createdAt: new Date(Date.UTC(2026, 10, 20, 12, i)), updatedAt: new Date(Date.UTC(2026, 10, 20, 12, i)) })));
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

describe("1. computeWindowStart for every existing kind of rule", () => {
  const DUE = ["2026-11-26", "2026-11-30", "2026-12-01", "2026-12-03", "2026-12-06", "2026-12-07", "2026-12-15", "2026-12-16", "2026-12-31", "2027-01-01", "2027-02-28", "2028-02-29"];
  const SPECS: [string, Json][] = [
    ["weekly, PERIOD_START", { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "week" }],
    ["twice a month, PERIOD_START", { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "half_month" }],
    ["monthly, PERIOD_START", { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "month" }],
    ["daily, PERIOD_START (not supported)", { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: "day" }],
    ["PERIOD_START with no unit", { windowMode: "PERIOD_START", windowDaysBefore: null, recurrenceUnit: null }],
    ["DAYS_BEFORE 4", { windowMode: "DAYS_BEFORE", windowDaysBefore: 4, recurrenceUnit: "month" }],
    ["DAYS_BEFORE 7", { windowMode: "DAYS_BEFORE", windowDaysBefore: 7, recurrenceUnit: null }],
    ["DAYS_BEFORE 0", { windowMode: "DAYS_BEFORE", windowDaysBefore: 0, recurrenceUnit: null }],
    ["DAYS_BEFORE with no number", { windowMode: "DAYS_BEFORE", windowDaysBefore: null, recurrenceUnit: null }],
    ["NONE", { windowMode: "NONE", windowDaysBefore: null, recurrenceUnit: "week" }],
    ["NONE with a number left over", { windowMode: "NONE", windowDaysBefore: 7, recurrenceUnit: "month" }],
    ["empty mode", { windowMode: "", windowDaysBefore: null, recurrenceUnit: "month" }],
  ];
  it("the window start of each rule kind for a spread of due dates", () => {
    const table = Object.fromEntries(SPECS.map(([name, spec]) => [name, Object.fromEntries(DUE.map((due) => [due, computeWindowStart(spec as never, due)]))]));
    expect(table).toMatchSnapshot();
  });
  it("whether a task is 'in its window' today, and whether its window reaches into this week", () => {
    const today = "2026-12-02";
    const rows = SPECS.flatMap(([name, spec]) => DUE.map((due) => {
      const start = computeWindowStart(spec as never, due);
      return `${name} | due ${due} | start ${start ?? "none"} | open today ${isInWindow(start, due, today)} | reaches 11/30–12/06 ${windowOverlapsRange(start, due, "2026-11-30", "2026-12-06")}`;
    }));
    expect(rows).toMatchSnapshot();
  });
});

describe("2. the calendar's data (GET /api/task-instances/range)", () => {
  it.each([
    ["this week", "2026-11-30", "2026-12-06"], ["next week", "2026-12-07", "2026-12-13"], ["December", "2026-12-01", "2026-12-31"], ["November", "2026-11-01", "2026-11-30"], ["a week with nothing due", "2026-12-21", "2026-12-27"],
  ])("%s, as an admin (sees everyone), as each supervisor (own tasks, never skipped)", async (_name, from, to) => {
    expect({ carlos: await range("carlos", from, to), hugo: await range("hugo", from, to), ivan: await range("ivan", from, to) }).toMatchSnapshot();
  });
  it("an admin's filters: 'my tasks only' and 'by owner'", async () => {
    expect({
      "carlos, my tasks only, December": await range("carlos", "2026-12-01", "2026-12-31", "&myOnly=1"),
      "carlos, owner = hugo, this week": await range("carlos", "2026-11-30", "2026-12-06", "&ownerId=hugo"),
      "carlos, owner = ivan, December": await range("carlos", "2026-12-01", "2026-12-31", "&ownerId=ivan"),
      "hugo asking for owner = ivan (ignored for a supervisor), this week": await range("hugo", "2026-11-30", "2026-12-06", "&ownerId=ivan"),
    }).toMatchSnapshot();
  });
});

describe("3. My Tasks and the calendar's first load (MyTasksBlock)", () => {
  it.each(["carlos", "hugo", "ivan"])("%s on Wednesday 12/02/2026", async (who) => {
    expect(await myTasks(who)).toMatchSnapshot();
  });
  it("the same people on the last days of the month, when the days-before window has opened", async () => {
    vi.setSystemTime(new Date("2026-12-28T18:00:00Z"));
    expect({ carlos: await myTasks("carlos"), hugo: await myTasks("hugo") }).toMatchSnapshot();
  });
  it("late in the evening Pacific, when the UTC date is already tomorrow", async () => {
    vi.setSystemTime(new Date("2026-12-03T06:30:00Z")); // 10:30 PM on 12/02 Pacific
    expect(await myTasks("hugo")).toMatchSnapshot();
  });
});

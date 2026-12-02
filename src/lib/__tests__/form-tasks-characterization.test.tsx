/**
 * CHARACTERIZATION of tasks that have a REAL linked form (daily forms, 624 forms, batch sheet, window tasks,
 * and the system-managed CAPA follow-up, quality review and maintenance work order), recorded on the code as
 * it was BEFORE manual tasks (no linked form) could be marked done. Nothing in this file is about manual tasks.
 *
 *   1. My Tasks: what each card shows, per form, status and role (text, buttons, the ⋯ menu trigger),
 *   2. the calendar's day panel: the same for each row, plus its "Open now" and "Period tasks done" lists,
 *   3. the routes POST /api/task-instances/[id]/complete, /reopen and /start: every answer and what is written.
 *
 * The results are compared with the ones stored next to this file (__snapshots__), which were written by the
 * unchanged code. If a later change alters any of them, this file fails.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createHash } from "crypto";
import { NextRequest } from "next/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../app/api/quality/__tests__/memdb"); return { prisma: makePrisma() }; });

import { getServerSession } from "next-auth";
import { resetDb, seed, table } from "../../app/api/quality/__tests__/memdb";
import { MyTasksClient, type TaskInstance } from "@/components/tasks/MyTasksClient";
import { DayPanel } from "@/components/tasks/TaskCalendar";
import { POST as COMPLETE } from "@/app/api/task-instances/[id]/complete/route";
import { POST as REOPEN } from "@/app/api/task-instances/[id]/reopen/route";
import { POST as START } from "@/app/api/task-instances/[id]/start/route";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;

const TODAY = "2026-12-02"; // Wednesday
/** Every real form key the app has, with the title of its rule. */
const FORMS: [string, string][] = [
  ["daily_cleaning", "Daily Cleaning"], ["preop", "Pre-Op Inspection"], ["monthly_cleaning", "Monthly Cleaning"], ["batch_sheet", "Batch Sheet - Julian Bakery"],
  ["receiving", "Receiving"], ["sop_review", "SOP Review"], ["preop_624", "Pre-Op Inspection — 624"], ["daily_cleaning_624", "Daily Cleaning — 624"],
  ["monthly_cleaning_624", "Monthly Cleaning — 624"], ["verification_624", "Scales & Thermometer Verification"], ["facilities_checklist_624", "Facilities Checklist"],
  ["foreign_matter_624", "Foreign Matter Inspection"], ["quality_capa", "CAPA follow-up"], ["quality_review", "Review customer incidents and CAPAs"], ["work_order", "Maintenance work order — 624"],
];
const WINDOW_FORMS = ["monthly_cleaning", "monthly_cleaning_624", "verification_624", "facilities_checklist_624", "foreign_matter_624", "quality_review", "work_order"];
const VIEWERS: [string, string, string][] = [["admin", "ADMIN", "admin-1"], ["supervisor (the owner)", "SUPERVISOR", "owner-1"], ["another supervisor", "SUPERVISOR", "other-1"]];

function inst(over: Partial<TaskInstance>): TaskInstance {
  return {
    id: "task-1", ruleTitle: "Task", facilityId: "fac-1", facilityName: "Julian Bakery", ownerId: "owner-1", ownerUserId: null, ownerName: "Olive Owner",
    formKey: "daily_cleaning", label: "", dueDate: TODAY, status: "DUE_TODAY", source: "MANUAL", needsAdminReview: false, reviewReason: null,
    doneByName: null, doneAt: null, completedLate: false, daysLate: null, missedReason: null, skipReason: null, skippedByName: null, skippedAt: null,
    windowStart: null, progress: null, ...over,
  };
}
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const buttons = (html: string) => Array.from(html.matchAll(/<button[^>]*>(.*?)<\/button>/g)).map((m) => (m[0].includes('aria-label="More options"') ? "⋯" : text(m[1]) || "(icon)"));
/** What a piece of a screen shows: its text, its buttons in order, and a fingerprint of its exact HTML. */
const shown = (html: string) => `${text(html)} || buttons: ${buttons(html).join(", ") || "none"} || html ${md5(html)}`;

const DUE: Record<string, string> = { UPCOMING: "2026-12-05", DUE_TODAY: TODAY, IN_PROGRESS: TODAY, OVERDUE: "2026-11-30", MISSED: "2026-11-30", DONE: TODAY, SKIPPED: TODAY };
const extra = (formKey: string, status: string): Partial<TaskInstance> => ({
  ...(formKey === "batch_sheet" ? { label: "ProGranola - Chocolate (30 Bowls)", source: "SCHEDULE" } : {}),
  ...(formKey === "work_order" ? { label: "WO-2026-001: Mixer 2 — The belt slips under load." } : {}),
  ...(status === "DONE" ? { doneAt: "2026-12-02T18:30:00Z", doneByName: "Olive Owner" } : {}),
  ...(status === "SKIPPED" ? { skippedAt: "2026-12-02T18:30:00Z", skippedByName: "Adam Admin", skipReason: "Not needed today" } : {}),
  ...(status === "MISSED" ? { missedReason: "Nobody was on site" } : {}),
});

describe("1. My Tasks: the card of a task with a real form", () => {
  const page = (role: string, userId: string, instances: TaskInstance[], windowInstances: TaskInstance[] = []) => renderToStaticMarkup(
    <MyTasksClient instances={instances} skippedInstances={[]} calendarInstances={[]} calendarWeekStart="2026-11-30" windowInstances={windowInstances}
      role={role} userId={userId} firstName="Test" owners={[]} today={TODAY} facilitySyncInfo={[]} />,
  );
  /** The cards area: from the first card to the Task Schedule heading. */
  const cards = (html: string) => { const a = html.indexOf('<div class="space-y-3 mb-4">'); return a === -1 ? "" : html.slice(a, html.indexOf("Task Schedule")).split("Open now")[0]; };
  const openNow = (html: string) => { const a = html.indexOf("Open now"); return a === -1 ? "" : html.slice(a, html.indexOf("Task Schedule")); };

  it.each(FORMS)("%s: the main list, for each status and viewer", (formKey, title) => {
    const out: Json = {};
    for (const status of ["DUE_TODAY", "IN_PROGRESS", "OVERDUE", "MISSED", "UPCOMING"]) for (const [who, role, userId] of VIEWERS) {
      // an admin's My Tasks opens on "my tasks", so the admin case is a task the admin owns
      out[`${status} | ${who}`] = shown(cards(page(role, userId, [inst({ formKey, ruleTitle: title, status, dueDate: DUE[status], ...(role === "ADMIN" ? { ownerId: userId, ownerName: "Adam Admin" } : {}), ...extra(formKey, status) })])));
    }
    expect(out).toMatchSnapshot();
  });
  it.each(WINDOW_FORMS)("%s: the 'Open now' card of a window task", (formKey) => {
    const title = FORMS.find(([k]) => k === formKey)![1];
    const out: Json = {};
    for (const status of ["UPCOMING", "IN_PROGRESS"]) for (const [who, role, userId] of VIEWERS) {
      out[`${status} | ${who}`] = shown(openNow(page(role, userId, [], [inst({ formKey, ruleTitle: title, status, dueDate: "2026-12-31", windowStart: "2026-12-01", ...(role === "ADMIN" ? { ownerId: userId, ownerName: "Adam Admin" } : {}), progress: formKey === "monthly_cleaning_624" ? { done: 3, total: 12 } : null, ...extra(formKey, status) })])));
    }
    expect(out).toMatchSnapshot();
  });
});

describe("2. the calendar's day panel: the row of a task with a real form", () => {
  const panel = (role: string, userId: string, date: string, props: { instances?: TaskInstance[]; windowTasks?: TaskInstance[]; donePeriodTasks?: TaskInstance[] }) => {
    const html = renderToStaticMarkup(<DayPanel date={date} instances={props.instances ?? []} today={TODAY} role={role} userId={userId}
      windowTasks={props.windowTasks} donePeriodTasks={props.donePeriodTasks} onClose={() => {}} onRefresh={() => {}} />);
    return html.slice(html.indexOf('<div class="flex-1 overflow-y-auto'));
  };
  it.each(FORMS)("%s: on its due day, for each status and viewer", (formKey, title) => {
    const out: Json = {};
    for (const status of ["UPCOMING", "DUE_TODAY", "IN_PROGRESS", "OVERDUE", "DONE", "SKIPPED", "MISSED"]) for (const [who, role, userId] of VIEWERS) {
      const task = inst({ formKey, ruleTitle: title, status, dueDate: DUE[status], ...extra(formKey, status), ...(status === "DONE" && formKey === "preop" ? { completedLate: true, daysLate: 2 } : {}) });
      out[`${status} | ${who}`] = shown(panel(role, userId, task.dueDate, { instances: [task] }));
    }
    // a task due tomorrow can be started from the panel; one due later cannot
    out["UPCOMING, due tomorrow | admin"] = shown(panel("ADMIN", "admin-1", "2026-12-03", { instances: [inst({ formKey, ruleTitle: title, status: "UPCOMING", dueDate: "2026-12-03", ...extra(formKey, "UPCOMING") })] }));
    expect(out).toMatchSnapshot();
  });
  it.each(WINDOW_FORMS)("%s: in 'Open now' and in 'Period tasks done'", (formKey) => {
    const title = FORMS.find(([k]) => k === formKey)![1];
    const out: Json = {};
    for (const [who, role, userId] of VIEWERS) {
      for (const status of ["UPCOMING", "IN_PROGRESS"]) out[`open now, ${status} | ${who}`] = shown(panel(role, userId, TODAY, { windowTasks: [inst({ formKey, ruleTitle: title, status, dueDate: "2026-12-31", windowStart: "2026-12-01", ...extra(formKey, status) })] }));
      out[`done on time | ${who}`] = shown(panel(role, userId, TODAY, { donePeriodTasks: [inst({ formKey, ruleTitle: title, status: "DONE", dueDate: "2026-12-31", windowStart: "2026-12-01", doneAt: "2026-12-01T21:00:00Z", doneByName: "Olive Owner" })] }));
      out[`done late | ${who}`] = shown(panel(role, userId, "2026-11-30", { donePeriodTasks: [inst({ formKey, ruleTitle: title, status: "DONE", dueDate: "2026-11-30", windowStart: "2026-11-01", doneAt: "2026-12-01T21:00:00Z", doneByName: "Olive Owner", completedLate: true, daysLate: 1 })] }));
    }
    expect(out).toMatchSnapshot();
  });
});

describe("3. the routes, for a task with a real form", () => {
  const USERS: Json = { "admin-1": "ADMIN", "owner-1": "SUPERVISOR", "other-1": "SUPERVISOR" };
  const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id], name: id, email: `${id}@example.com` } } : null);
  const post = (handler: (req: NextRequest, ctx: { params: { id: string } }) => Promise<Response>, id: string, body?: unknown) =>
    handler(new NextRequest(`http://localhost/api/task-instances/${id}/x`, { method: "POST", ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), { params: { id } });
  const answer = async (r: Promise<Response>) => { const res = await r; return `${res.status} ${JSON.stringify(await res.json())}`; };
  const row = (id: string) => { const t = table("ruleInstance").find((r) => r.id === id)!; return JSON.stringify({ ...t, createdAt: undefined, updatedAt: undefined }); };
  const audits = () => table("taskInstanceAudit").map((a) => `${a.instanceId} | ${a.action} | ${a.userId} | ${a.note}`);

  function world(formKey: string) {
    resetDb();
    seed("user", Object.entries(USERS).map(([id, role]) => ({ id, name: id, role, active: true })));
    seed("facility", [{ id: "fac-1", name: "Julian Bakery" }]);
    seed("taskRule", [{ id: "rule-1", title: "Rule", facilityId: "fac-1", ownerId: "owner-1", triggerType: "RECURRING", formKey, windowMode: "NONE" }]);
    const base = { ruleId: "rule-1", label: "", ownerUserId: null, completedLate: false, daysLate: null, doneAt: null, doneById: null, skippedAt: null, skippedById: null, skipReason: null, completedBySubmissionId: null, missedReason: null, markedMissedById: null, markedMissedAt: null };
    seed("ruleInstance", [
      { ...base, id: "upcoming", status: "UPCOMING", dueDate: new Date("2026-12-05T00:00:00Z") },
      { ...base, id: "due-today", status: "DUE_TODAY", dueDate: new Date("2026-12-02T00:00:00Z") },
      { ...base, id: "in-progress", status: "IN_PROGRESS", dueDate: new Date("2026-12-02T00:00:00Z") },
      { ...base, id: "overdue", status: "OVERDUE", dueDate: new Date("2026-11-30T00:00:00Z") },
      { ...base, id: "done-by-form", status: "DONE", dueDate: new Date("2026-12-01T00:00:00Z"), doneAt: new Date("2026-12-01T20:00:00Z"), doneById: "owner-1", ownerUserId: "owner-1", completedBySubmissionId: "submission-1" },
      { ...base, id: "done-late-by-form", status: "DONE", dueDate: new Date("2026-11-28T00:00:00Z"), doneAt: new Date("2026-12-01T20:00:00Z"), doneById: "owner-1", ownerUserId: "owner-1", completedBySubmissionId: "submission-2", completedLate: true, daysLate: 3 },
      { ...base, id: "missed-past", status: "MISSED", dueDate: new Date("2026-11-30T00:00:00Z"), missedReason: "Nobody was on site", markedMissedById: "owner-1", markedMissedAt: new Date("2026-12-01T18:00:00Z"), ownerUserId: "owner-1" },
      { ...base, id: "skipped-past", status: "SKIPPED", dueDate: new Date("2026-11-30T00:00:00Z"), skippedAt: new Date("2026-11-30T18:00:00Z"), skippedById: "admin-1", skipReason: "Holiday closure", ownerUserId: "owner-1" },
      { ...base, id: "skipped-today", status: "SKIPPED", dueDate: new Date("2026-12-02T00:00:00Z"), skippedAt: new Date("2026-12-02T17:00:00Z"), skippedById: "admin-1", skipReason: "Line is down", ownerUserId: "owner-1" },
      { ...base, id: "skipped-future", status: "SKIPPED", dueDate: new Date("2026-12-10T00:00:00Z"), skippedAt: new Date("2026-12-02T17:00:00Z"), skippedById: "admin-1", skipReason: "Not scheduled", ownerUserId: "owner-1" },
    ]);
  }
  const IDS = ["upcoming", "due-today", "in-progress", "overdue", "done-by-form", "done-late-by-form", "missed-past", "skipped-past", "skipped-today", "skipped-future"];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(new Date("2026-12-02T18:00:00Z")); // Wednesday December 2, 2026, 10:00 AM Pacific
    for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  });

  it.each(FORMS.map(([k]) => k))("%s: 'Mark done' (complete) is refused for every status and viewer, and writes nothing", async (formKey) => {
    const out: Json = {};
    world(formKey);
    const before = IDS.map(row).join("\n");
    for (const who of ["admin-1", "owner-1", "other-1", null]) for (const id of [...IDS, "no-such-task"]) {
      as(who);
      out[`${who ?? "nobody signed in"} | ${id} | good note`] = await answer(post(COMPLETE, id, { note: "Checked and finished." }));
    }
    as("admin-1");
    out["admin-1 | due-today | short note"] = await answer(post(COMPLETE, "due-today", { note: "too short" }));
    out["admin-1 | due-today | no body"] = await answer(post(COMPLETE, "due-today"));
    expect(IDS.map(row).join("\n")).toBe(before);
    expect(audits()).toEqual([]);
    expect(out).toMatchSnapshot();
  });

  it.each(FORMS.map(([k]) => k))("%s: reopen — every answer, and exactly what it writes for MISSED and SKIPPED", async (formKey) => {
    const out: Json = {};
    for (const who of ["admin-1", "owner-1", "other-1", null]) {
      world(formKey);
      as(who);
      for (const id of [...IDS, "no-such-task"]) out[`${who ?? "nobody signed in"} | ${id}`] = await answer(post(REOPEN, id));
      out[`${who ?? "nobody signed in"} | rows afterwards`] = IDS.map(row);
      out[`${who ?? "nobody signed in"} | audit rows`] = audits();
    }
    world(formKey);
    as("admin-1");
    out["admin-1 | missed-past | with a note"] = await answer(post(REOPEN, "missed-past", { note: "Marked missed by mistake" }));
    out["admin-1 | done-by-form | with a note"] = await answer(post(REOPEN, "done-by-form", { note: "Please let me redo this one" }));
    out["admin-1 | done-by-form | with a reason"] = await answer(post(REOPEN, "done-by-form", { reason: "Please let me redo this one" }));
    out["with a note | audit rows"] = audits();
    out["with a note | done-by-form afterwards"] = row("done-by-form");
    expect(out).toMatchSnapshot();
  });

  it.each(FORMS.map(([k]) => k))("%s: Start — every answer and the status afterwards", async (formKey) => {
    const out: Json = {};
    for (const who of ["admin-1", "owner-1", "other-1", null]) {
      world(formKey);
      as(who);
      for (const id of [...IDS, "no-such-task"]) out[`${who ?? "nobody signed in"} | ${id}`] = await answer(post(START, id));
      out[`${who ?? "nobody signed in"} | statuses afterwards`] = IDS.map((id) => `${id}: ${table("ruleInstance").find((r) => r.id === id)!.status}`);
      expect(audits()).toEqual([]);
    }
    expect(out).toMatchSnapshot();
  });
});

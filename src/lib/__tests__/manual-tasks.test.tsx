/**
 * Manual tasks: tasks whose rule has no linked form. One kind ("manual"; an old rule with an empty form key
 * means the same), finished by a person with "Mark done" and a note, and reopened by an admin with a reason.
 * Real routes over the in-memory database, and the real screens rendered to HTML. The project's tests have
 * no browser, so no click is simulated: what a click does is tested through the functions the buttons call.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import { resolve } from "path";
import { NextRequest } from "next/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../app/api/quality/__tests__/memdb"); return { prisma: makePrisma() }; });
vi.mock("@/lib/google-sheets-fetcher", () => ({ fetchSheetRows: vi.fn(async () => ({ rows: [] })), invalidateSheetCache: vi.fn() }));

import { getServerSession } from "next-auth";
import { resetDb, seed, table } from "../../app/api/quality/__tests__/memdb";
import { MyTasksClient, MarkDoneModal, type TaskInstance } from "@/components/tasks/MyTasksClient";
import { DayPanel, CompletionDetails } from "@/components/tasks/TaskCalendar";
import { TaskRulesClient } from "@/app/(dashboard)/dashboard/admin/task-rules/TaskRulesClient";
import { POST as COMPLETE, GET as COMPLETION_NOTE } from "@/app/api/task-instances/[id]/complete/route";
import { POST as REOPEN } from "@/app/api/task-instances/[id]/reopen/route";
import { POST as START } from "@/app/api/task-instances/[id]/start/route";
import { POST as SKIP } from "@/app/api/task-instances/[id]/skip/route";
import { POST as MISSED } from "@/app/api/task-instances/[id]/missed/route";
import { POST as NEW_RULE } from "@/app/api/task-rules/route";
import { PATCH as EDIT_RULE } from "@/app/api/task-rules/[id]/route";
import {
  MANUAL_FORM_KEY, MANUAL_TASK_LABEL, MANUAL_NOTE_MIN, OPEN_TASK_STATUSES, isManualTask, normalizeFormKey, openStatusForDueDate,
  canReopenDoneTask, requestMarkDone, requestReopenDone, submitDialog,
} from "@/lib/manual-task";
import { TASK_FORM_REGISTRY, getFormKeyOptions } from "@/lib/task-form-registry";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const read = (rel: string) => readFileSync(resolve(__dirname, rel), "utf8");

const TODAY = "2026-12-02"; // Wednesday
/** The three ways a manual task's form key can be stored. They must behave as one. */
const MANUAL_KEYS: [string, string | null][] = [["'manual'", "manual"], ["empty (an old rule)", null], ["an empty string", ""]];

// ── screens ─────────────────────────────────────────────────────────────────────────────────────────────
function inst(over: Partial<TaskInstance>): TaskInstance {
  return {
    id: "task-1", ruleTitle: "Send Samples to EMSL Analytical", facilityId: "fac-1", facilityName: "Julian Bakery", ownerId: "owner-1", ownerUserId: null, ownerName: "Olive Owner",
    formKey: "manual", label: "", dueDate: TODAY, status: "DUE_TODAY", source: "MANUAL", needsAdminReview: false, reviewReason: null,
    doneByName: null, doneAt: null, completedLate: false, daysLate: null, missedReason: null, skipReason: null, skippedByName: null, skippedAt: null,
    windowStart: null, progress: null, ...over,
  };
}
const text = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const buttons = (html: string) => Array.from(html.matchAll(/<button[^>]*>(.*?)<\/button>/g)).map((m) => (m[0].includes('aria-label="More options"') ? "⋯" : text(m[1]) || "(icon)"));
const myTasks = (role: string, userId: string, instances: TaskInstance[], windowInstances: TaskInstance[] = []) => renderToStaticMarkup(
  <MyTasksClient instances={instances} skippedInstances={[]} calendarInstances={[]} calendarWeekStart="2026-11-30" windowInstances={windowInstances}
    role={role} userId={userId} firstName="Test" owners={[]} today={TODAY} facilitySyncInfo={[]} />,
);
const cards = (html: string) => { const a = html.indexOf('<div class="space-y-3 mb-4">'); return a === -1 ? "" : html.slice(a, html.indexOf("Task Schedule")).split("Open now")[0]; };
const openNow = (html: string) => { const a = html.indexOf("Open now"); return a === -1 ? "" : html.slice(a, html.indexOf("Task Schedule")); };
const panel = (role: string, userId: string, date: string, props: { instances?: TaskInstance[]; windowTasks?: TaskInstance[]; donePeriodTasks?: TaskInstance[]; notes?: Record<string, string | null> }) => {
  const html = renderToStaticMarkup(<DayPanel date={date} instances={props.instances ?? []} today={TODAY} role={role} userId={userId}
    windowTasks={props.windowTasks} donePeriodTasks={props.donePeriodTasks} initialCompletionNotes={props.notes} onClose={() => {}} onRefresh={() => {}} />);
  return html.slice(html.indexOf('<div class="flex-1 overflow-y-auto'));
};
const DUE: Record<string, string> = { UPCOMING: "2026-12-10", DUE_TODAY: TODAY, IN_PROGRESS: TODAY, OVERDUE: "2026-11-30" };

// ── routes ──────────────────────────────────────────────────────────────────────────────────────────────
const USERS: Json = { "admin-1": "ADMIN", "admin-2": "ADMIN", "owner-1": "SUPERVISOR", "other-1": "SUPERVISOR" };
const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id], name: id, email: `${id}@example.com` } } : null);
const at = (iso: string) => vi.setSystemTime(new Date(iso));
type Handler = (req: NextRequest, ctx: { params: { id: string } }) => Promise<Response>;
const call = async (handler: Handler, id: string, body?: unknown, method = "POST"): Promise<[number, Json]> => {
  const res = await handler(new NextRequest(`http://localhost/api/task-instances/${id}/x`, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), { params: { id } });
  return [res.status, await res.json()];
};
const task = (id: string) => table("ruleInstance").find((r) => r.id === id)!;
const audits = (id: string) => table("taskInstanceAudit").filter((a) => a.instanceId === id).map((a) => [a.action, a.userId, a.note]);
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const BLANK = { label: "", ownerUserId: null, completedLate: false, daysLate: null, doneAt: null, doneById: null, skippedAt: null, skippedById: null, skipReason: null, completedBySubmissionId: null, missedReason: null, markedMissedById: null, markedMissedAt: null };
const NOTE = "Samples were sent by FedEx.";

/** Rules of every kind, each with a few tasks. `key` is how the manual rule's form key is stored. */
function world(key: string | null = "manual") {
  resetDb();
  seed("user", Object.entries(USERS).map(([id, role]) => ({ id, name: id === "owner-1" ? "Olive Owner" : id, role, active: true })));
  seed("facility", [{ id: "fac-1", name: "Julian Bakery" }]);
  seed("taskRule", [
    { id: "rule-manual", title: "Send Samples to EMSL Analytical", facilityId: "fac-1", ownerId: "owner-1", triggerType: "ONE_OFF", formKey: key, recurrenceStart: day("2026-12-01") },
    { id: "rule-form", title: "Daily Cleaning", facilityId: "fac-1", ownerId: "owner-1", triggerType: "PRODUCTION_DAY", formKey: "daily_cleaning", recurrenceStart: day("2026-01-01") },
    { id: "rule-capa", title: "CAPA follow-up", facilityId: "fac-1", ownerId: "owner-1", triggerType: "ONE_OFF", formKey: "quality_capa", recurrenceStart: day("2026-01-01") },
    { id: "rule-wo", title: "Maintenance work order", facilityId: "fac-1", ownerId: "owner-1", triggerType: "ONE_OFF", formKey: "work_order", recurrenceStart: day("2026-01-01") },
    { id: "rule-review", title: "Review customer incidents and CAPAs", facilityId: "fac-1", ownerId: "owner-1", triggerType: "RECURRING", formKey: "quality_review", recurrenceStart: day("2026-01-01") },
  ]);
  const m = { ...BLANK, ruleId: "rule-manual" };
  const doneByHand = { status: "DONE", doneAt: new Date("2026-12-01T20:00:00Z"), doneById: "owner-1", ownerUserId: "owner-1" };
  seed("ruleInstance", [
    { ...m, id: "upcoming", status: "UPCOMING", dueDate: day("2026-12-10") },
    { ...m, id: "due-today", status: "DUE_TODAY", dueDate: day("2026-12-02") },
    { ...m, id: "in-progress", status: "IN_PROGRESS", dueDate: day("2026-12-02") },
    { ...m, id: "overdue", status: "OVERDUE", dueDate: day("2026-11-30") },
    { ...m, id: "done-past", ...doneByHand, dueDate: day("2026-11-28"), completedLate: true, daysLate: 3 },
    { ...m, id: "done-today", ...doneByHand, dueDate: day("2026-12-02"), doneAt: new Date("2026-12-02T17:00:00Z") },
    { ...m, id: "done-future", ...doneByHand, dueDate: day("2026-12-10") },
    { ...m, id: "done-by-submission", ...doneByHand, dueDate: day("2026-12-01"), completedBySubmissionId: "submission-9" },
    { ...m, id: "missed", status: "MISSED", dueDate: day("2026-11-30"), missedReason: "Nobody was on site", markedMissedById: "owner-1", markedMissedAt: new Date("2026-12-01T18:00:00Z"), ownerUserId: "owner-1" },
    { ...m, id: "skipped", status: "SKIPPED", dueDate: day("2026-12-02"), skippedAt: new Date("2026-12-02T17:00:00Z"), skippedById: "admin-1", skipReason: "Not needed this time", ownerUserId: "owner-1" },
    { ...BLANK, ruleId: "rule-form", id: "form-done", ...doneByHand, dueDate: day("2026-12-01"), completedBySubmissionId: "submission-1" },
    { ...BLANK, ruleId: "rule-form", id: "form-due", status: "DUE_TODAY", dueDate: day("2026-12-02") },
    { ...BLANK, ruleId: "rule-capa", id: "capa-done", ...doneByHand, dueDate: day("2026-12-01") },
    { ...BLANK, ruleId: "rule-wo", id: "wo-done", ...doneByHand, dueDate: day("2026-12-01"), completedBySubmissionId: "wo-1" },
    { ...BLANK, ruleId: "rule-review", id: "review-done", ...doneByHand, dueDate: day("2026-11-30") },
  ]);
  seed("taskInstanceAudit", [{ id: "a-1", instanceId: "done-today", action: "COMPLETED", userId: "owner-1", note: "Sent with tracking 7788.", createdAt: new Date("2026-12-02T17:00:00Z") }]);
}

beforeEach(() => {
  vi.clearAllMocks();
  at("2026-12-02T18:00:00Z"); // Wednesday December 2, 2026, 10:00 AM Pacific
  world();
  as("owner-1");
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("decision 1 — one kind: 'manual', and an empty form key means the same", () => {
  it("isManualTask: 'manual', empty, blank, null and undefined are manual; every real form key is not", () => {
    for (const key of ["manual", "", "  ", null, undefined]) expect(isManualTask(key), String(key)).toBe(true);
    for (const key of Object.keys(TASK_FORM_REGISTRY).filter((k) => k !== "manual")) expect(isManualTask(key), key).toBe(false);
    expect(isManualTask("some_future_form")).toBe(false);
    expect(MANUAL_FORM_KEY).toBe("manual");
    expect(MANUAL_TASK_LABEL).toBe("Manual task (no form)");
  });
  it("normalizeFormKey: nothing chosen is stored as 'manual'; a chosen form is kept", () => {
    for (const v of [undefined, null, "", "   ", 0, false, {}]) expect(normalizeFormKey(v), String(v)).toBe("manual");
    expect(normalizeFormKey("manual")).toBe("manual");
    expect(normalizeFormKey("daily_cleaning")).toBe("daily_cleaning");
    expect(normalizeFormKey(" receiving ")).toBe("receiving");
  });

  describe("Task Rules", () => {
    const NEW = { title: "Call the lab", facilityId: "fac-1", ownerId: "owner-1", triggerType: "ONE_OFF", recurrenceStart: "2026-12-10" };
    const post = async (body: Json): Promise<[number, Json]> => { const res = await NEW_RULE(new NextRequest("http://localhost/api/task-rules", { method: "POST", body: JSON.stringify(body) })); return [res.status, await res.json()]; };
    const patch = async (id: string, body: Json): Promise<[number, Json]> => { const res = await EDIT_RULE(new NextRequest(`http://localhost/api/task-rules/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: { id } }); return [res.status, await res.json()]; };

    it.each([["no form key sent", {}], ["an empty one", { formKey: "" }], ["null", { formKey: null }], ["'manual'", { formKey: "manual" }]])("a rule created with %s stores 'manual'", async (_n, extra) => {
      as("admin-1");
      const [status, body] = await post({ ...NEW, ...extra });
      expect(status).toBe(201);
      expect(body.formKey).toBe("manual");
      expect(table("taskRule").find((r) => r.id === body.id)!.formKey).toBe("manual");
    });
    it("a rule created with a real form keeps it; an unknown form is still refused", async () => {
      as("admin-1");
      expect((await post({ ...NEW, formKey: "receiving" }))[1].formKey).toBe("receiving");
      expect((await post({ ...NEW, formKey: "nonsense" }))[0]).toBe(400);
    });
    it("end to end: a one-off rule made with the default gets its task, and the owner marks it done", async () => {
      as("admin-1");
      const [, rule] = await post(NEW);
      const created = table("ruleInstance").filter((r) => r.ruleId === rule.id);
      expect(created.map((t) => [t.status, t.dueDate.toISOString().slice(0, 10)])).toEqual([["UPCOMING", "2026-12-10"]]);
      as("owner-1");
      expect(await call(COMPLETE, created[0].id, { note: "Called and confirmed." })).toEqual([200, { ok: true }]);
      expect(task(created[0].id)).toMatchObject({ status: "DONE", doneById: "owner-1", completedLate: false, daysLate: null });
    });
    it("editing a rule: an empty or missing 'Linked Form' is saved as 'manual'; a real form is kept; other edits leave the form key alone", async () => {
      world(null);
      as("admin-1");
      expect((await patch("rule-manual", { title: "Send Samples (renamed)" }))[0]).toBe(200);
      expect(table("taskRule").find((r) => r.id === "rule-manual")!.formKey).toBeNull(); // not sent, not touched
      for (const formKey of ["", null]) {
        expect((await patch("rule-manual", { formKey }))[0], String(formKey)).toBe(200);
        expect(table("taskRule").find((r) => r.id === "rule-manual")!.formKey, String(formKey)).toBe("manual");
      }
      expect((await patch("rule-form", { formKey: "" }))[0]).toBe(200); // a form rule turned into a manual one
      expect(table("taskRule").find((r) => r.id === "rule-form")!.formKey).toBe("manual");
      expect((await patch("rule-manual", { formKey: "receiving" }))[0]).toBe(200);
      expect(table("taskRule").find((r) => r.id === "rule-manual")!.formKey).toBe("receiving");
    });
    it("the page: the dropdown's first option is 'Manual task (no form)', it is the default, and '— none —' is gone", () => {
      const src = read("../../app/(dashboard)/dashboard/admin/task-rules/TaskRulesClient.tsx");
      expect(src).toContain("formKey: MANUAL_FORM_KEY,");
      expect(src).toContain("<option value={MANUAL_FORM_KEY}>{MANUAL_TASK_LABEL}</option>");
      expect(src).toContain("value={isManualTask(form.formKey) ? MANUAL_FORM_KEY : form.formKey}");
      expect(src).not.toContain("— none —");
      // the registry's own "manual" entry is not listed a second time
      expect(src).toContain("getFormKeyOptions().filter((fk) => fk.value !== MANUAL_FORM_KEY)");
      expect(getFormKeyOptions().filter((fk) => fk.value !== MANUAL_FORM_KEY).map((f) => f.value)).not.toContain("manual");
    });
    it("the page: a manual rule and an old empty one both read 'Manual task (no form)' in the list; a form rule reads its form", () => {
      const rule = (id: string, formKey: string | null) => ({
        id, title: `Rule ${id}`, description: null, facilityId: "fac-1", facilityName: "Julian Bakery", ownerId: "owner-1", ownerName: "Olive Owner", triggerType: "ONE_OFF", recurrenceUnit: null, recurrenceEvery: 1,
        recurrenceStart: "2026-12-01", recurrenceEndOfMonth: false, formKey, productName: null, isActive: true, windowMode: "NONE", windowDaysBefore: null, isArchived: false, archivedAt: null,
        instanceCount: 1, openInstanceCount: 1, completedInstanceCount: 0, auditCount: 0, createdAt: "2026-11-25T22:43:00Z",
      });
      const html = renderToStaticMarkup(<TaskRulesClient rules={[rule("a", "manual"), rule("b", null), rule("c", ""), rule("d", "receiving")] as never} facilities={[]} users={[]} syncStatuses={[]} />);
      expect(html.split("Manual task (no form)").length - 1).toBe(3);
      expect(html).toContain("Receiving Record");
      expect(html).not.toContain(">Manual Task<");
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("decisions 3 and 4 — the card offers 'Mark done', never Start or Continue, wherever the task is shown", () => {
  describe.each(MANUAL_KEYS)("form key stored as %s", (_name, formKey) => {
    it("My Tasks: due today, in progress and overdue cards have 'Mark done' and no Start/Continue", () => {
      for (const status of ["DUE_TODAY", "IN_PROGRESS", "OVERDUE"]) {
        const owner = buttons(cards(myTasks("SUPERVISOR", "owner-1", [inst({ formKey, status, dueDate: DUE[status] })])));
        expect(owner, status).toEqual(status === "OVERDUE" ? ["Mark done", "⋯"] : ["Mark done"]); // ⋯ = "Mark as missed" for the owner of an overdue task
        const admin = buttons(cards(myTasks("ADMIN", "admin-1", [inst({ formKey, status, dueDate: DUE[status], ownerId: "admin-1" })])));
        expect(admin, status).toEqual(["Mark done", "⋯"]); // ⋯ = Skip task (and Mark as missed when overdue)
      }
    });
    it("My Tasks, 'Open now': a manual task with a window has 'Mark done' (upcoming or in progress), and Skip for an admin", () => {
      for (const status of ["UPCOMING", "IN_PROGRESS"]) {
        const windowed = inst({ formKey, status, dueDate: "2026-12-31", windowStart: "2026-12-01" });
        expect(buttons(openNow(myTasks("SUPERVISOR", "owner-1", [], [windowed]))), status).toEqual(["Mark done"]);
        expect(buttons(openNow(myTasks("ADMIN", "admin-1", [], [{ ...windowed, ownerId: "admin-1" }]))), status).toEqual(["Mark done", "⋯"]);
      }
    });
    it("day panel: 'Mark done' on its due day in every open status — also for a task due next week, which a form task cannot be started from", () => {
      for (const status of ["UPCOMING", "DUE_TODAY", "IN_PROGRESS", "OVERDUE"]) {
        expect(buttons(panel("SUPERVISOR", "owner-1", DUE[status], { instances: [inst({ formKey, status, dueDate: DUE[status] })] })), status).toEqual(status === "OVERDUE" ? ["Mark done", "⋯"] : ["Mark done"]);
        expect(buttons(panel("ADMIN", "admin-1", DUE[status], { instances: [inst({ formKey, status, dueDate: DUE[status] })] })), status).toEqual(["Mark done", "⋯"]);
      }
      // the same day, a task with a real form: nothing to press (it is more than a day away)
      expect(buttons(panel("SUPERVISOR", "owner-1", "2026-12-10", { instances: [inst({ formKey: "receiving", status: "UPCOMING", dueDate: "2026-12-10" })] }))).toEqual([]);
    });
    it("day panel, 'Open now' list: a windowed manual task has 'Mark done' there too", () => {
      const windowed = inst({ formKey, status: "UPCOMING", dueDate: "2026-12-31", windowStart: "2026-12-01" });
      expect(buttons(panel("SUPERVISOR", "owner-1", TODAY, { windowTasks: [windowed] }))).toEqual(["Mark done"]);
      expect(buttons(panel("ADMIN", "admin-1", TODAY, { windowTasks: [windowed] }))).toEqual(["Mark done", "⋯"]);
      // a window task with a form keeps no button there, as before
      expect(buttons(panel("SUPERVISOR", "owner-1", TODAY, { windowTasks: [{ ...windowed, formKey: "monthly_cleaning" }] }))).toEqual([]);
    });
    it("a finished, skipped or missed manual task offers no 'Mark done'", () => {
      for (const status of ["DONE", "SKIPPED", "MISSED"]) {
        expect(buttons(panel("SUPERVISOR", "owner-1", TODAY, { instances: [inst({ formKey, status })] })), status).not.toContain("Mark done");
        expect(text(panel("SUPERVISOR", "owner-1", TODAY, { instances: [inst({ formKey, status })] })), status).not.toMatch(/\bStart\b|Continue/);
      }
    });
    it("nowhere does it say Start or Continue", () => {
      const all = [
        ...["DUE_TODAY", "IN_PROGRESS", "OVERDUE"].map((status) => cards(myTasks("ADMIN", "admin-1", [inst({ formKey, status, dueDate: DUE[status], ownerId: "admin-1" })]))),
        ...["UPCOMING", "IN_PROGRESS"].map((status) => openNow(myTasks("SUPERVISOR", "owner-1", [], [inst({ formKey, status, dueDate: "2026-12-31", windowStart: "2026-12-01" })]))),
        ...["UPCOMING", "DUE_TODAY", "IN_PROGRESS", "OVERDUE"].map((status) => panel("ADMIN", "admin-1", DUE[status], { instances: [inst({ formKey, status, dueDate: DUE[status] })] })),
      ];
      for (const html of all) { expect(text(html)).not.toMatch(/\bStart\b|Continue|Starting/); expect(html).toContain("Mark done"); }
    });
  });
  it("the three ways of storing the form key give exactly the same HTML on every screen", () => {
    const render = (formKey: string | null) => [
      ...["DUE_TODAY", "IN_PROGRESS", "OVERDUE"].map((status) => cards(myTasks("ADMIN", "admin-1", [inst({ formKey, status, dueDate: DUE[status], ownerId: "admin-1" })]))),
      openNow(myTasks("SUPERVISOR", "owner-1", [], [inst({ formKey, status: "UPCOMING", dueDate: "2026-12-31", windowStart: "2026-12-01" })])),
      ...["UPCOMING", "DUE_TODAY", "IN_PROGRESS", "OVERDUE", "DONE", "SKIPPED", "MISSED"].map((status) => panel("ADMIN", "admin-1", DUE[status] ?? TODAY, { instances: [inst({ formKey, status, dueDate: DUE[status] ?? TODAY, ...(status === "DONE" ? { doneAt: "2026-12-02T17:00:00Z", doneByName: "Olive Owner" } : {}) })], notes: { "task-1": "Sent." } })),
    ].join("\n");
    expect(render(null)).toBe(render("manual"));
    expect(render("")).toBe(render("manual"));
  });
  it("the Start route itself is untouched: called directly on a manual task it still answers as before", async () => {
    expect(await call(START, "due-today")).toEqual([200, { id: "due-today", status: "IN_PROGRESS", formKey: "manual" }]);
    expect(read("../../app/api/task-instances/[id]/start/route.ts")).not.toContain("manual-task");
    // and such a task can still be marked done
    expect((await call(COMPLETE, "due-today", { note: NOTE }))[0]).toBe(200);
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("decisions 2 and 4 — Mark done (POST /api/task-instances/[id]/complete)", () => {
  describe.each(MANUAL_KEYS)("rule's form key stored as %s", (_name, key) => {
    beforeEach(() => { world(key); as("owner-1"); });

    it("a note shorter than 10 characters is refused and nothing is written", async () => {
      for (const note of [undefined, "", "   ", "too short", "123456789", "  123456789  "]) {
        expect(await call(COMPLETE, "due-today", note === undefined ? {} : { note }), String(note)).toEqual([400, { error: "Note must be at least 10 characters" }]);
      }
      expect(task("due-today").status).toBe("DUE_TODAY");
      expect(audits("due-today")).toEqual([]);
    });
    it("with a note it is accepted from every open status — upcoming, due today, in progress, overdue", async () => {
      for (const id of ["upcoming", "due-today", "in-progress", "overdue"]) {
        expect(await call(COMPLETE, id, { note: NOTE }), id).toEqual([200, { ok: true }]);
        expect(task(id), id).toMatchObject({ status: "DONE", doneById: "owner-1", ownerUserId: "owner-1" });
        expect(task(id).doneAt.toISOString(), id).toBe("2026-12-02T18:00:00.000Z");
        expect(audits(id), id).toEqual([["COMPLETED", "owner-1", NOTE]]);
      }
      expect(OPEN_TASK_STATUSES).toEqual(["UPCOMING", "DUE_TODAY", "OVERDUE", "IN_PROGRESS"]);
    });
    it("a task that is already done, skipped or missed is refused", async () => {
      for (const id of ["done-today", "skipped", "missed"]) expect(await call(COMPLETE, id, { note: NOTE }), id).toEqual([400, { error: "Instance cannot be completed in its current state" }]);
    });
    it("who: the owner and any admin; another supervisor and a visitor are refused", async () => {
      as("other-1"); expect((await call(COMPLETE, "due-today", { note: NOTE }))[0]).toBe(403);
      as(null); expect((await call(COMPLETE, "due-today", { note: NOTE }))[0]).toBe(401);
      expect(task("due-today").status).toBe("DUE_TODAY");
      as("admin-1"); expect((await call(COMPLETE, "due-today", { note: NOTE }))[0]).toBe(200);
      // done by the admin, recorded as such; the task stays with its owner
      expect(task("due-today")).toMatchObject({ status: "DONE", doneById: "admin-1", ownerUserId: "owner-1" });
      expect(audits("due-today")).toEqual([["COMPLETED", "admin-1", NOTE]]);
      expect((await call(COMPLETE, "no-such-task", { note: NOTE }))[0]).toBe(404);
    });
    it("lateness: early and on the due date are not late; after it, late by the number of Pacific calendar days", async () => {
      await call(COMPLETE, "upcoming", { note: NOTE }); // due 12/10, done 12/02
      expect(task("upcoming")).toMatchObject({ completedLate: false, daysLate: null });
      await call(COMPLETE, "due-today", { note: NOTE }); // due 12/02, done 12/02
      expect(task("due-today")).toMatchObject({ completedLate: false, daysLate: null });
      await call(COMPLETE, "overdue", { note: NOTE }); // due 11/30, done 12/02
      expect(task("overdue")).toMatchObject({ completedLate: true, daysLate: 2 });
    });
    it("across midnight Pacific: 11:59 PM on the due date is on time, 12:01 AM the next day is one day late", async () => {
      at("2026-12-03T07:59:00Z"); // 11:59 PM on 12/02 Pacific — already 12/03 in UTC
      await call(COMPLETE, "due-today", { note: NOTE });
      expect(task("due-today")).toMatchObject({ status: "DONE", completedLate: false, daysLate: null });
      at("2026-12-03T08:01:00Z"); // 12:01 AM on 12/03 Pacific
      await call(COMPLETE, "in-progress", { note: NOTE });
      expect(task("in-progress")).toMatchObject({ status: "DONE", completedLate: true, daysLate: 1 });
      at("2026-12-11T07:30:00Z"); // 11:30 PM on 12/10 Pacific: the due date of "upcoming"
      await call(COMPLETE, "upcoming", { note: NOTE });
      expect(task("upcoming")).toMatchObject({ completedLate: false, daysLate: null });
    });
  });
  it("a task with a real form, or a system-managed one, is still refused", async () => {
    as("admin-1");
    for (const id of ["form-due", "form-done", "capa-done", "wo-done", "review-done"]) expect((await call(COMPLETE, id, { note: NOTE }))[1], id).toEqual({ error: "Only manual tasks can be completed via this endpoint" });
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("decision 2 — the note is shown in the calendar's day panel", () => {
  const get = (id: string) => call(COMPLETION_NOTE, id, undefined, "GET");
  it("GET /api/task-instances/[id]/complete returns the note of the COMPLETED audit row, to the owner and to admins only", async () => {
    expect(await get("done-today")).toEqual([200, { note: "Sent with tracking 7788." }]);
    as("admin-1"); expect(await get("done-today")).toEqual([200, { note: "Sent with tracking 7788." }]);
    as("other-1"); expect((await get("done-today"))[0]).toBe(403);
    as(null); expect((await get("done-today"))[0]).toBe(401);
    as("admin-1"); expect((await get("no-such-task"))[0]).toBe(404);
  });
  it("no note for a task that is not done, was done without one, or has a real form", async () => {
    as("admin-1");
    for (const id of ["due-today", "overdue", "skipped", "missed", "done-past", "form-done", "wo-done", "capa-done"]) expect(await get(id), id).toEqual([200, { note: null }]);
  });
  it("the note written at 'Mark done' is the one read back; after a reopen and a second completion, the newest one", async () => {
    await call(COMPLETE, "due-today", { note: "First attempt, sent by mail." });
    expect((await get("due-today"))[1]).toEqual({ note: "First attempt, sent by mail." });
    as("admin-1"); await call(REOPEN, "due-today", { reason: "The samples came back." });
    expect((await get("due-today"))[1]).toEqual({ note: null }); // open again: nothing to show
    at("2026-12-02T20:00:00Z");
    as("owner-1"); await call(COMPLETE, "due-today", { note: "Sent again, by courier." });
    expect((await get("due-today"))[1]).toEqual({ note: "Sent again, by courier." });
  });
  it("it does not write anything", async () => {
    const before = JSON.stringify([table("ruleInstance"), table("taskInstanceAudit")]);
    as("admin-1"); await get("done-today"); await get("due-today");
    expect(JSON.stringify([table("ruleInstance"), table("taskInstanceAudit")])).toBe(before);
  });
  it("the day panel shows 'Completed by … · time' and the note under a done manual task", () => {
    const done = inst({ status: "DONE", doneAt: "2026-12-02T18:30:00Z", doneByName: "Olive Owner" });
    const html = panel("SUPERVISOR", "owner-1", TODAY, { instances: [done], notes: { "task-1": "Sent with tracking 7788." } });
    expect(text(html)).toContain("Completed by Olive Owner · 12/02/2026, 10:30 AM PT");
    expect(text(html)).toContain("Note: Sent with tracking 7788.");
    expect(html.indexOf("Completed by Olive Owner")).toBeLessThan(html.indexOf("Sent with tracking 7788."));
    // before the note has been read (or when there is none) the line is there without a note
    const pending = panel("SUPERVISOR", "owner-1", TODAY, { instances: [done] });
    expect(text(pending)).toContain("Completed by Olive Owner · 12/02/2026, 10:30 AM PT");
    expect(pending).not.toContain("data-completion-note");
  });
  it("a done task with a real form gets no such block, with or without a note in hand", () => {
    const html = panel("ADMIN", "admin-1", TODAY, { instances: [inst({ formKey: "receiving", status: "DONE", doneAt: "2026-12-02T18:30:00Z", doneByName: "Olive Owner" })], notes: { "task-1": "should never show" } });
    expect(html).not.toContain("data-completion-details");
    expect(html).not.toContain("should never show");
  });
  it("a windowed manual task that is done shows its note in 'Period tasks done' as well", () => {
    const done = inst({ status: "DONE", dueDate: "2026-12-31", windowStart: "2026-12-01", doneAt: "2026-12-01T21:00:00Z", doneByName: "Olive Owner" });
    expect(text(panel("SUPERVISOR", "owner-1", TODAY, { donePeriodTasks: [done], notes: { "task-1": "Done early this month." } }))).toContain("Note: Done early this month.");
    expect(panel("SUPERVISOR", "owner-1", TODAY, { donePeriodTasks: [{ ...done, formKey: "monthly_cleaning" }], notes: { "task-1": "never" } })).not.toContain("never");
  });
  it("CompletionDetails: with a name and time, without them, with and without a note; text is shown as text", () => {
    const render = (over: Json, note?: string | null) => text(renderToStaticMarkup(<CompletionDetails inst={{ id: "t", doneByName: "Olive Owner", doneAt: "2026-12-02T18:30:00Z", ...over }} note={note} />));
    expect(render({}, "All good.")).toBe("Completed by Olive Owner · 12/02/2026, 10:30 AM PT Note: All good.");
    expect(render({ doneByName: null, doneAt: null })).toBe("Completed");
    expect(render({}, null)).toBe("Completed by Olive Owner · 12/02/2026, 10:30 AM PT");
    expect(renderToStaticMarkup(<CompletionDetails inst={{ id: "t", doneByName: null, doneAt: null }} note={'<b>bold</b> & "quoted"'} />)).toContain("&lt;b&gt;bold&lt;/b&gt; &amp; &quot;quoted&quot;");
  });
  it("the panel reads the note itself for each done manual task it shows, and only for those", () => {
    const src = read("../../components/tasks/TaskCalendar.tsx");
    expect(src).toContain('[...instances, ...donePeriodTasks].filter((i) => i.status === "DONE" && isManualTask(i.formKey))');
    expect(src).toContain("fetch(`/api/task-instances/${id}/complete`)");
    expect(src).toContain("{isDone && isManual && <CompletionDetails inst={inst} note={completionNote} />}");
  });
  it("My Tasks still does not list completed tasks", () => {
    expect(cards(myTasks("SUPERVISOR", "owner-1", [inst({ status: "DONE", doneAt: "2026-12-02T18:30:00Z", doneByName: "Olive Owner" })]))).toBe("");
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("decision 6 — a failed 'Mark done' says so and keeps the dialog open with the note", () => {
  const answer = (ok: boolean, status: number, body: unknown) => async () => ({ ok, status, json: async () => body });
  it("requestMarkDone: null when saved; otherwise a message that names the reason and says nothing was saved", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    expect(await requestMarkDone("t1", NOTE, async (url, init) => { calls.push([url, init]); return { ok: true, status: 200, json: async () => ({ ok: true }) }; })).toBeNull();
    expect(calls).toEqual([["/api/task-instances/t1/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note: NOTE }) }]]);
    expect(await requestMarkDone("t1", NOTE, answer(false, 400, { error: "Only manual tasks can be completed via this endpoint" })))
      .toBe("The task could not be marked done (Only manual tasks can be completed via this endpoint). Nothing was saved. Your text is still here: try again.");
    expect(await requestMarkDone("t1", NOTE, answer(false, 403, { error: "Forbidden" }))).toContain("(Forbidden)");
    expect(await requestMarkDone("t1", NOTE, answer(false, 500, {}))).toContain("(the server answered 500)");
    expect(await requestMarkDone("t1", NOTE, async () => ({ ok: false, status: 502, json: async () => { throw new Error("not json"); } }))).toContain("(the server answered 502)");
    expect(await requestMarkDone("t1", NOTE, async () => { throw new Error("offline"); })).toBe("The task could not be marked done (no connection). Nothing was saved. Your text is still here: try again.");
  });
  it("against the real route: a refusal comes back as a message, a success as null", async () => {
    const real = (async (url: string, init?: RequestInit) => {
      const id = url.split("/")[3];
      const res = await COMPLETE(new NextRequest(`http://localhost${url}`, { method: "POST", body: init?.body as string }), { params: { id } });
      return { ok: res.ok, status: res.status, json: () => res.json() };
    });
    expect(await requestMarkDone("form-due", NOTE, real)).toContain("Only manual tasks can be completed via this endpoint");
    expect(task("form-due").status).toBe("DUE_TODAY");
    as("other-1"); expect(await requestMarkDone("due-today", NOTE, real)).toContain("(Forbidden)");
    as("owner-1"); expect(await requestMarkDone("due-today", NOTE, real)).toBeNull();
    expect(task("due-today").status).toBe("DONE");
  });
  it("the confirm button: on failure it shows the message and unlocks; it never clears the text or closes; on success it stays locked", async () => {
    const log: string[] = [];
    const ui = { setBusy: (b: boolean) => log.push(`busy ${b}`), setError: (m: string | null) => log.push(`error ${m}`) };
    expect(await submitDialog("  Samples sent.  ", async (t) => { log.push(`submit "${t}"`); return "It failed."; }, ui)).toBe(false);
    expect(log).toEqual(["busy true", "error null", 'submit "Samples sent."', "error It failed.", "busy false"]);
    log.length = 0;
    expect(await submitDialog("Samples sent.", async () => null, ui)).toBe(true);
    expect(log).toEqual(["busy true", "error null"]); // the owner of the dialog closes it
    log.length = 0;
    expect(await submitDialog("short", async () => { log.push("submit"); return null; }, ui)).toBe(false);
    expect(log).toEqual([]); // too short: nothing is sent
    expect(MANUAL_NOTE_MIN).toBe(10);
  });
  it("the dialog, after a failure: the note as typed is still in the box, the message is shown, and the button can be pressed again", () => {
    const html = renderToStaticMarkup(<MarkDoneModal inst={inst({})} onClose={() => {}} onConfirm={async () => null}
      initialNote="Samples sent by FedEx, tracking 7788." initialError="The task could not be marked done (no connection). Nothing was saved. Your text is still here: try again." />);
    expect(html).toMatch(/<textarea[^>]*>Samples sent by FedEx, tracking 7788\.<\/textarea>/);
    expect(html).toMatch(/<p role="alert" data-mark-done-error="true"[^>]*>The task could not be marked done \(no connection\)\. Nothing was saved\. Your text is still here: try again\.<\/p>/);
    expect(html).toMatch(/<button class="[^"]*bg-\[#C41E3A\][^"]*">Mark as Done<\/button>/); // not disabled, not "Saving…"
    // a fresh dialog has no message and its button is disabled until 10 characters are typed
    const fresh = renderToStaticMarkup(<MarkDoneModal inst={inst({})} onClose={() => {}} onConfirm={async () => null} />);
    expect(fresh).not.toContain("role=\"alert\"");
    expect(fresh).toMatch(/<button disabled="" class="[^"]*">Mark as Done<\/button>/);
  });
  it("My Tasks: the handler returns the message before anything is closed or refreshed", () => {
    const src = read("../../components/tasks/MyTasksClient.tsx");
    const handler = src.slice(src.indexOf("async function handleMarkDone"), src.indexOf("async function handleReopen"));
    expect(handler.indexOf("if (problem) return problem;")).toBeGreaterThan(-1);
    expect(handler.indexOf("if (problem) return problem;")).toBeLessThan(handler.indexOf("setDoneModalInst(null)"));
    expect(handler.indexOf("setDoneModalInst(null)")).toBeLessThan(handler.indexOf("router.refresh()"));
    expect(src).toContain("onClick={() => { void submitDialog(note, onConfirm, { setBusy: setSubmitting, setError }); }}");
  });
  it("day panel: 'Mark done' and the new 'Reopen' use the same rule; the dialog shows the message itself", () => {
    const src = read("../../components/tasks/TaskCalendar.tsx");
    const save = src.slice(src.indexOf("async function saveOrExplain"), src.indexOf("async function handleReopen"));
    expect(save.indexOf("if (problem) return problem;")).toBeLessThan(save.indexOf("close();"));
    expect(src).toContain("saveOrExplain(doneInst, () => requestMarkDone(doneInst.id, n), () => setDoneInst(null))");
    expect(src).toContain("saveOrExplain(reopenDoneInst, () => requestReopenDone(reopenDoneInst.id, r), () => setReopenDoneInst(null))");
    expect(src).toContain('<p role="alert" data-dialog-error');
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("decision 5 — an admin reopens a manual task that was marked done", () => {
  const REASON = "Marked done by mistake.";
  describe.each(MANUAL_KEYS)("rule's form key stored as %s", (_name, key) => {
    beforeEach(() => { world(key); as("admin-1"); });

    it("needs a reason of at least 10 characters; without one nothing changes", async () => {
      for (const body of [undefined, {}, { reason: "" }, { reason: "too short" }, { reason: "   123456789 " }, { note: "short" }]) {
        expect(await call(REOPEN, "done-today", body), JSON.stringify(body)).toEqual([400, { error: "Reason must be at least 10 characters" }]);
      }
      expect(task("done-today")).toMatchObject({ status: "DONE", doneById: "owner-1" });
      expect(audits("done-today")).toEqual([["COMPLETED", "owner-1", "Sent with tracking 7788."]]);
    });
    it("clears who/when/lateness, recalculates the status from the due date, and logs the reason", async () => {
      for (const [id, status] of [["done-past", "OVERDUE"], ["done-today", "DUE_TODAY"], ["done-future", "UPCOMING"]]) {
        expect(await call(REOPEN, id, { reason: REASON }), id).toEqual([200, { id, status }]);
        expect(task(id), id).toMatchObject({ status, doneAt: null, doneById: null, completedLate: false, daysLate: null, ownerUserId: "owner-1", completedBySubmissionId: null });
        expect(audits(id).at(-1), id).toEqual(["reopened", "admin-1", REASON]);
      }
      expect(audits("done-today")).toEqual([["COMPLETED", "owner-1", "Sent with tracking 7788."], ["reopened", "admin-1", REASON]]); // the history is kept
    });
    it("the status follows the Pacific date, also just before and just after midnight", async () => {
      at("2026-12-03T07:59:00Z"); // 11:59 PM on 12/02 Pacific
      expect((await call(REOPEN, "done-today", { reason: REASON }))[1].status).toBe("DUE_TODAY");
      world(key); as("admin-1");
      at("2026-12-03T08:01:00Z"); // 12:01 AM on 12/03 Pacific
      expect((await call(REOPEN, "done-today", { reason: REASON }))[1].status).toBe("OVERDUE");
    });
    it("admins only: the owner, another supervisor and a visitor are refused, and nothing changes", async () => {
      for (const who of ["owner-1", "other-1"]) { as(who); expect(await call(REOPEN, "done-today", { reason: REASON }), who).toEqual([403, { error: "Admin only" }]); }
      as(null); expect((await call(REOPEN, "done-today", { reason: REASON }))[0]).toBe(401);
      expect(task("done-today").status).toBe("DONE");
      as("admin-2"); expect((await call(REOPEN, "done-today", { reason: REASON }))[0]).toBe(200); // any admin
    });
    it("a reopened task can be marked done again, and reopened again", async () => {
      await call(REOPEN, "done-today", { reason: REASON });
      as("owner-1"); expect((await call(COMPLETE, "done-today", { note: "Really sent this time." }))[0]).toBe(200);
      as("admin-1"); expect((await call(REOPEN, "done-today", { reason: "Still not right." }))[0]).toBe(200);
      expect(audits("done-today").map((a) => a[0])).toEqual(["COMPLETED", "reopened", "COMPLETED", "reopened"]);
    });
    it("a manual-rule task that a form submission completed is still refused", async () => {
      expect(await call(REOPEN, "done-by-submission", { reason: REASON })).toEqual([400, { error: "Cannot reopen a task with status DONE" }]);
      expect(task("done-by-submission")).toMatchObject({ status: "DONE", completedBySubmissionId: "submission-9" });
    });
    it("MISSED and SKIPPED manual tasks reopen exactly as before: no reason needed, owner released, default note", async () => {
      expect(await call(REOPEN, "missed")).toEqual([200, { id: "missed", status: "OVERDUE" }]);
      expect(task("missed")).toMatchObject({ status: "OVERDUE", missedReason: null, markedMissedById: null, markedMissedAt: null, ownerUserId: null });
      expect(audits("missed")).toEqual([["reopened", "admin-1", "Reopened by admin to OVERDUE"]]);
      expect(await call(REOPEN, "skipped", { note: "Line is back up" })).toEqual([200, { id: "skipped", status: "DUE_TODAY" }]);
      expect(task("skipped")).toMatchObject({ status: "DUE_TODAY", skippedAt: null, skippedById: null, skipReason: null, ownerUserId: null });
      expect(audits("skipped")).toEqual([["reopened", "admin-1", "Line is back up"]]);
    });
    it("open tasks cannot be 'reopened'", async () => {
      for (const id of ["upcoming", "due-today", "in-progress", "overdue"]) expect((await call(REOPEN, id, { reason: REASON }))[0], id).toBe(400);
    });
  });
  it("a done task with a real form or a system-managed one (CAPA follow-up, work order, quality review) is refused, with or without a reason", async () => {
    as("admin-1");
    const before = JSON.stringify(table("ruleInstance"));
    for (const id of ["form-done", "capa-done", "wo-done", "review-done"]) for (const body of [undefined, { reason: REASON }, { note: REASON }]) {
      expect(await call(REOPEN, id, body), id).toEqual([400, { error: "Cannot reopen a task with status DONE" }]);
    }
    expect(JSON.stringify(table("ruleInstance"))).toBe(before);
    expect(table("taskInstanceAudit")).toHaveLength(1);
  });
  it("the control: 'Reopen' in the ⋯ menu of a done manual task, for admins only", () => {
    expect(canReopenDoneTask("ADMIN", { status: "DONE", formKey: "manual" })).toBe(true);
    expect(canReopenDoneTask("ADMIN", { status: "DONE", formKey: null })).toBe(true);
    expect(canReopenDoneTask("SUPERVISOR", { status: "DONE", formKey: "manual" })).toBe(false);
    for (const formKey of ["daily_cleaning", "batch_sheet", "quality_capa", "work_order", "quality_review"]) expect(canReopenDoneTask("ADMIN", { status: "DONE", formKey }), formKey).toBe(false);
    for (const status of ["UPCOMING", "DUE_TODAY", "IN_PROGRESS", "OVERDUE", "MISSED", "SKIPPED"]) expect(canReopenDoneTask("ADMIN", { status, formKey: "manual" }), status).toBe(false);
    const done = (formKey: string | null) => inst({ formKey, status: "DONE", doneAt: "2026-12-02T18:30:00Z", doneByName: "Olive Owner" });
    for (const [, key] of MANUAL_KEYS) {
      expect(buttons(panel("ADMIN", "admin-1", TODAY, { instances: [done(key)] }))).toEqual(["⋯"]);
      expect(buttons(panel("SUPERVISOR", "owner-1", TODAY, { instances: [done(key)] }))).toEqual([]);
    }
    expect(buttons(panel("ADMIN", "admin-1", TODAY, { instances: [done("receiving")] }))).toEqual([]);
    const src = read("../../components/tasks/TaskCalendar.tsx");
    expect(src).toContain('if (onReopenDone && canReopenDoneTask(role, inst)) dots.push({ label: "Reopen", onClick: () => onReopenDone(inst) });');
    // it sits right after Skip task and the existing Reopen of missed and skipped tasks
    expect(src.indexOf('dots.push({ label: "Skip task"')).toBeLessThan(src.indexOf("canReopenDoneTask(role, inst)) dots.push"));
    expect(src).toContain('<SimpleModal title="Reopen Task" inst={reopenDoneInst} confirmLabel="Reopen"');
  });
  it("requestReopenDone: posts the reason; a refusal becomes a message", async () => {
    const calls: unknown[] = [];
    expect(await requestReopenDone("t9", REASON, async (url, init) => { calls.push([url, init?.body]); return { ok: true, status: 200, json: async () => ({}) }; })).toBeNull();
    expect(calls).toEqual([["/api/task-instances/t9/reopen", JSON.stringify({ reason: REASON })]]);
    expect(await requestReopenDone("t9", REASON, async () => ({ ok: false, status: 400, json: async () => ({ error: "Cannot reopen a task with status DONE" }) })))
      .toBe("The task could not be reopened (Cannot reopen a task with status DONE). Nothing was saved. Your text is still here: try again.");
  });
  it("openStatusForDueDate", () => {
    expect([openStatusForDueDate("2026-12-01", TODAY), openStatusForDueDate(TODAY, TODAY), openStatusForDueDate("2026-12-03", TODAY)]).toEqual(["OVERDUE", "DUE_TODAY", "UPCOMING"]);
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("Skip task and Mark as missed stay exactly as they were", () => {
  describe.each(MANUAL_KEYS)("rule's form key stored as %s", (_name, key) => {
    beforeEach(() => world(key));
    it("Skip: admin only, reason required, any open status", async () => {
      as("owner-1"); expect((await call(SKIP, "due-today", { reason: "Not needed today" }))[0]).toBe(403);
      as("admin-1"); expect((await call(SKIP, "due-today", { reason: "short" }))[0]).toBe(400);
      expect(await call(SKIP, "due-today", { reason: "Not needed today" })).toEqual([200, { id: "due-today", status: "SKIPPED" }]);
      expect(task("due-today")).toMatchObject({ status: "SKIPPED", skippedById: "admin-1", skipReason: "Not needed today" });
    });
    it("Mark as missed: the owner or an admin, only when overdue", async () => {
      as("owner-1");
      expect((await call(MISSED, "due-today", { reason: "Nobody was on site" }))[0]).toBe(400);
      expect(await call(MISSED, "overdue", { reason: "Nobody was on site" })).toEqual([200, { id: "overdue", status: "MISSED" }]);
      expect(task("overdue")).toMatchObject({ status: "MISSED", missedReason: "Nobody was on site", markedMissedById: "owner-1" });
    });
  });
});

describe("what was not touched", () => {
  it("the files that must not change do not know about the new helper", () => {
    for (const f of ["task-completion.ts", "task-generator.ts", "calendar-generator.ts", "window-tasks.ts", "task-reminders.ts", "task-escalation.ts", "task-form-registry.ts", "task-rule-form.ts", "task-rule-update.ts"]) expect(read(`../${f}`), f).not.toContain("manual-task");
    for (const f of ["../../components/tasks/MyTasksBlock.tsx", "../../app/api/task-instances/range/route.ts", "../../app/api/task-instances/[id]/start/route.ts", "../../app/api/task-instances/[id]/skip/route.ts", "../../app/api/task-instances/[id]/missed/route.ts", "../../app/api/cron/task-generator/route.ts"]) expect(read(f), f).not.toContain("manual-task");
  });
  it("every place that decides 'is this a manual task' uses the one helper", () => {
    const files = ["../../components/tasks/MyTasksClient.tsx", "../../components/tasks/TaskCalendar.tsx", "../../app/api/task-instances/[id]/complete/route.ts", "../../app/api/task-instances/[id]/reopen/route.ts", "../../app/(dashboard)/dashboard/admin/task-rules/TaskRulesClient.tsx"];
    for (const f of files) { const src = read(f); expect(src, f).toContain("isManualTask("); expect(src, f).not.toMatch(/formKey\s*[!=]==\s*"manual"/); expect(src, f).not.toContain('!inst.formKey ||'); }
    for (const f of ["../../app/api/task-rules/route.ts", "../../app/api/task-rules/[id]/route.ts"]) expect(read(f), f).toContain("normalizeFormKey(");
  });
});

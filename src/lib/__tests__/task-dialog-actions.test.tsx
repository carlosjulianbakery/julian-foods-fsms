/**
 * Skip task and Mark as missed (My Tasks and the calendar's day panel) and the day panel's Reopen of a done
 * manual task: when the server refuses or cannot be reached, the dialog shows the reason, stays open with the
 * text as typed and its button works again; on success it closes and the page refreshes, as before.
 *
 * The project's tests have no browser, so no click is simulated. Each dialog is driven here through the very
 * functions its confirm button and its handler call, against the real routes over the in-memory database.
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
vi.mock("@/lib/notify", () => ({ notifyUser: vi.fn() }));

import { getServerSession } from "next-auth";
import { resetDb, seed, table } from "../../app/api/quality/__tests__/memdb";
import { SkipModal, MarkMissedModal, type TaskInstance } from "@/components/tasks/MyTasksClient";
import { SimpleModal } from "@/components/tasks/TaskCalendar";
import { POST as SKIP } from "@/app/api/task-instances/[id]/skip/route";
import { POST as MISSED } from "@/app/api/task-instances/[id]/missed/route";
import { POST as REOPEN } from "@/app/api/task-instances/[id]/reopen/route";
import { requestSkipTask, requestMarkMissed, saveTaskAction, submitDialogOnce } from "@/lib/task-dialog-actions";
import { requestReopenDone } from "@/lib/manual-task";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type FetchLike = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
const session = getServerSession as unknown as MockFn;
const read = (rel: string) => readFileSync(resolve(__dirname, rel), "utf8");
const USERS: Json = { "admin-1": "ADMIN", "owner-1": "SUPERVISOR", "other-1": "SUPERVISOR" };
const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id], name: id, email: `${id}@example.com` } } : null);
const task = (id: string) => table("ruleInstance").find((r) => r.id === id)!;
const audits = (id: string) => table("taskInstanceAudit").filter((a) => a.instanceId === id).map((a) => [a.action, a.userId, a.note]);
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const REASON = "Nobody was on site that day.";

/** A browser's fetch, answered by the real routes. Counts what was sent. */
const sent: { url: string; body: unknown }[] = [];
const realFetch: FetchLike = async (url, init) => {
  sent.push({ url, body: JSON.parse((init?.body as string) ?? "{}") });
  const [, , , id, action] = url.split("/");
  const handler = { skip: SKIP, missed: MISSED, reopen: REOPEN }[action as "skip" | "missed" | "reopen"];
  const res = await handler(new NextRequest(`http://localhost${url}`, { method: "POST", body: init?.body as string }), { params: { id } });
  return { ok: res.ok, status: res.status, json: () => res.json() };
};
const offline: FetchLike = async () => { throw new TypeError("Failed to fetch"); };
const refuses = (status: number, body: unknown): FetchLike => async () => ({ ok: false, status, json: async () => body });

/** The five controls: what each sends, with whom it works, and a task it is refused for. */
const CONTROLS: { name: string; request: (id: string, text: string, f: FetchLike) => Promise<string | null>; failure: string; goodTask: string; goodUser: string; refusedTask: string; refusedBecause: string; after: Json }[] = [
  { name: "My Tasks — Skip task", request: requestSkipTask, failure: "The task could not be skipped", goodTask: "due-today", goodUser: "admin-1", refusedTask: "done", refusedBecause: "Instance is already DONE", after: { status: "SKIPPED", skippedById: "admin-1", skipReason: REASON } },
  { name: "My Tasks — Mark as missed", request: requestMarkMissed, failure: "The task could not be marked as missed", goodTask: "overdue", goodUser: "owner-1", refusedTask: "due-today", refusedBecause: "Only OVERDUE instances can be marked as missed", after: { status: "MISSED", markedMissedById: "owner-1", missedReason: REASON } },
  { name: "day panel — Skip task", request: requestSkipTask, failure: "The task could not be skipped", goodTask: "overdue", goodUser: "admin-1", refusedTask: "skipped", refusedBecause: "Instance is already SKIPPED", after: { status: "SKIPPED", skippedById: "admin-1", skipReason: REASON } },
  { name: "day panel — Mark as missed", request: requestMarkMissed, failure: "The task could not be marked as missed", goodTask: "overdue", goodUser: "admin-1", refusedTask: "done", refusedBecause: "Only OVERDUE instances can be marked as missed", after: { status: "MISSED", markedMissedById: "admin-1", missedReason: REASON } },
  { name: "day panel — Reopen (a done manual task)", request: requestReopenDone, failure: "The task could not be reopened", goodTask: "done", goodUser: "admin-1", refusedTask: "done-by-form", refusedBecause: "Cannot reopen a task with status DONE", after: { status: "DUE_TODAY", doneAt: null, doneById: null } },
];

/** A dialog as the person has it in front of them, driven by the same two functions the real ones use. */
function dialog(control: (typeof CONTROLS)[number], taskId: string, fetchImpl: FetchLike) {
  const state = { open: true, text: "", busy: false, error: null as string | null, refreshed: 0 };
  const lock = { current: false };
  const ui = { setBusy: (b: boolean) => { state.busy = b; }, setError: (m: string | null) => { state.error = m; } };
  // the handler: MyTasksClient's handleSkip / handleMarkMissed and TaskCalendar's saveOrExplain all do exactly this
  const handler = (text: string) => saveTaskAction(() => control.request(taskId, text, fetchImpl), () => { state.open = false; state.refreshed++; });
  return { state, type: (t: string) => { state.text = t; }, press: () => submitDialogOnce(lock, state.text, handler, ui) };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-02T18:00:00Z")); // Wednesday December 2, 2026, 10:00 AM Pacific
  sent.length = 0;
  resetDb();
  seed("user", Object.entries(USERS).map(([id, role]) => ({ id, name: id, role, active: true })));
  seed("facility", [{ id: "fac-1", name: "Julian Bakery" }]);
  seed("taskRule", [
    { id: "rule-manual", title: "Send Samples to EMSL Analytical", facilityId: "fac-1", ownerId: "owner-1", triggerType: "ONE_OFF", formKey: "manual", recurrenceStart: day("2026-12-01") },
    { id: "rule-form", title: "Daily Cleaning", facilityId: "fac-1", ownerId: "owner-1", triggerType: "PRODUCTION_DAY", formKey: "daily_cleaning", recurrenceStart: day("2026-01-01") },
  ]);
  const blank = { label: "", ownerUserId: null, completedLate: false, daysLate: null, doneAt: null, doneById: null, skippedAt: null, skippedById: null, skipReason: null, completedBySubmissionId: null, missedReason: null, markedMissedById: null, markedMissedAt: null };
  seed("ruleInstance", [
    { ...blank, ruleId: "rule-manual", id: "due-today", status: "DUE_TODAY", dueDate: day("2026-12-02") },
    { ...blank, ruleId: "rule-manual", id: "overdue", status: "OVERDUE", dueDate: day("2026-11-30") },
    { ...blank, ruleId: "rule-manual", id: "done", status: "DONE", dueDate: day("2026-12-02"), doneAt: new Date("2026-12-02T17:00:00Z"), doneById: "owner-1", ownerUserId: "owner-1" },
    { ...blank, ruleId: "rule-manual", id: "skipped", status: "SKIPPED", dueDate: day("2026-12-02"), skippedAt: new Date("2026-12-02T17:00:00Z"), skippedById: "admin-1", skipReason: "Not needed this time", ownerUserId: "owner-1" },
    { ...blank, ruleId: "rule-form", id: "done-by-form", status: "DONE", dueDate: day("2026-12-01"), doneAt: new Date("2026-12-01T20:00:00Z"), doneById: "owner-1", ownerUserId: "owner-1", completedBySubmissionId: "submission-1" },
  ]);
  as("admin-1");
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

describe.each(CONTROLS)("$name", (control) => {
  it("the server refuses: the dialog stays open, shows the server's message, keeps the typed text, and the button works again", async () => {
    as(control.goodUser);
    const before = JSON.stringify([table("ruleInstance"), table("taskInstanceAudit")]);
    const d = dialog(control, control.refusedTask, realFetch);
    d.type(REASON);
    expect(await d.press()).toBe(false);
    expect(d.state).toEqual({ open: true, text: REASON, busy: false, refreshed: 0, error: `${control.failure} (${control.refusedBecause}). Nothing was saved. Your text is still here: try again.` });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify([table("ruleInstance"), table("taskInstanceAudit")])).toBe(before); // nothing was written
  });
  it("not allowed (403) and not signed in (401) are reported the same way", async () => {
    as("other-1");
    const d = dialog(control, control.goodTask, realFetch);
    d.type(REASON);
    await d.press();
    expect(d.state).toMatchObject({ open: true, text: REASON, busy: false, refreshed: 0 });
    expect(d.state.error).toMatch(/\((Forbidden|Admin only)\)\. Nothing was saved\./);
    as(null);
    await d.press();
    expect(d.state.error).toContain("(Unauthorized). Nothing was saved.");
    expect(d.state).toMatchObject({ open: true, text: REASON, busy: false, refreshed: 0 });
  });
  it("no connection (the request throws): same, with a general message", async () => {
    const d = dialog(control, control.goodTask, offline);
    d.type(REASON);
    expect(await d.press()).toBe(false);
    expect(d.state).toEqual({ open: true, text: REASON, busy: false, refreshed: 0, error: `${control.failure} (no connection). Nothing was saved. Your text is still here: try again.` });
  });
  it("a server error with no readable message: the status is given instead", async () => {
    for (const f of [refuses(500, {}), refuses(502, "<html>Bad gateway</html>"), (async () => ({ ok: false, status: 504, json: async () => { throw new Error("not json"); } })) as FetchLike]) {
      const d = dialog(control, control.goodTask, f);
      d.type(REASON);
      await d.press();
      expect(d.state.error).toMatch(new RegExp(`^${control.failure} \\(the server answered 50[024]\\)\\. Nothing was saved\\.`));
      expect(d.state).toMatchObject({ open: true, text: REASON, busy: false, refreshed: 0 });
    }
  });
  it("after a failure the same dialog can be sent again, and then it works", async () => {
    as(control.goodUser);
    let fail = true;
    const flaky: FetchLike = (url, init) => (fail ? offline(url, init) : realFetch(url, init));
    const d = dialog(control, control.goodTask, flaky);
    d.type(REASON);
    await d.press();
    expect(d.state).toMatchObject({ open: true, busy: false, text: REASON });
    fail = false;
    expect(await d.press()).toBe(true);
    expect(d.state).toMatchObject({ open: false, error: null, refreshed: 1 });
    expect(task(control.goodTask)).toMatchObject(control.after);
  });
  it("success: the dialog closes and the page refreshes once, and the task is changed exactly as the route always did", async () => {
    as(control.goodUser);
    const d = dialog(control, control.goodTask, realFetch);
    d.type(`  ${REASON}  `); // sent trimmed, as before
    expect(await d.press()).toBe(true);
    expect(d.state).toMatchObject({ open: false, error: null, refreshed: 1, busy: true }); // the button stays locked while the dialog goes away
    expect(sent).toEqual([{ url: `/api/task-instances/${control.goodTask}/${control.name.includes("Skip") ? "skip" : control.name.includes("missed") ? "missed" : "reopen"}`, body: { reason: REASON } }]);
    expect(task(control.goodTask)).toMatchObject(control.after);
    expect(audits(control.goodTask).at(-1)).toEqual([control.name.includes("Skip") ? "skipped" : control.name.includes("missed") ? "missed" : "reopened", control.goodUser, REASON]);
  });
  it("a second press while the first request is on its way sends nothing", async () => {
    as(control.goodUser);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let requests = 0;
    const slow: FetchLike = async (url, init) => { requests++; await gate; return realFetch(url, init); };
    const d = dialog(control, control.goodTask, slow);
    d.type(REASON);
    const first = d.press();
    const second = d.press();
    const third = d.press();
    expect(await second).toBe(false);
    expect(await third).toBe(false);
    expect(requests).toBe(1);
    expect(d.state).toMatchObject({ open: true, busy: true });
    release();
    expect(await first).toBe(true);
    expect(requests).toBe(1);
    expect(sent).toHaveLength(1);
    expect(d.state).toMatchObject({ open: false, refreshed: 1 });
    expect(audits(control.goodTask).filter((a) => a[2] === REASON)).toHaveLength(1); // written once
  });
  it("a reason shorter than 10 characters is not sent at all (the rule did not change)", async () => {
    const d = dialog(control, control.goodTask, realFetch);
    for (const t of ["", "   ", "too short", "123456789"]) { d.type(t); expect(await d.press(), t).toBe(false); }
    expect(sent).toEqual([]);
    expect(d.state).toMatchObject({ open: true, busy: false, error: null, refreshed: 0 });
  });
});

describe("the dialogs after a failure, as drawn", () => {
  const inst: TaskInstance = {
    id: "task-1", ruleTitle: "Send Samples to EMSL Analytical", facilityId: "fac-1", facilityName: "Julian Bakery", ownerId: "owner-1", ownerUserId: null, ownerName: "Olive Owner",
    formKey: "manual", label: "", dueDate: "2026-11-30", status: "OVERDUE", source: "MANUAL", needsAdminReview: false, reviewReason: null,
    doneByName: null, doneAt: null, completedLate: false, daysLate: null, missedReason: null, skipReason: null, skippedByName: null, skippedAt: null, windowStart: null, progress: null,
  };
  const MESSAGE = "The task could not be skipped (no connection). Nothing was saved. Your text is still here: try again.";
  const ok = async () => null;
  const DIALOGS: [string, string, (text?: string, error?: string) => string][] = [
    ["My Tasks — Skip task", "Skip task", (t, e) => renderToStaticMarkup(<SkipModal inst={inst} onClose={() => {}} onConfirm={ok} initialReason={t} initialError={e} />)],
    ["My Tasks — Mark as missed", "Mark as Missed", (t, e) => renderToStaticMarkup(<MarkMissedModal inst={inst} onClose={() => {}} onConfirm={ok} initialReason={t} initialError={e} />)],
    ["day panel — Skip task", "Skip task", (t, e) => renderToStaticMarkup(<SimpleModal title="Skip Task" inst={inst} confirmLabel="Skip task" confirmClass="bg-gray-600 hover:bg-gray-700" requireText placeholder="Explain why…" onClose={() => {}} onConfirm={ok} initialText={t} initialError={e} />)],
    ["day panel — Mark as missed", "Mark missed", (t, e) => renderToStaticMarkup(<SimpleModal title="Mark as Missed" inst={inst} confirmLabel="Mark missed" confirmClass="bg-[#C41E3A] hover:bg-[#a3172f]" requireText placeholder="Explain why…" onClose={() => {}} onConfirm={ok} initialText={t} initialError={e} />)],
    ["day panel — Reopen (a done manual task)", "Reopen", (t, e) => renderToStaticMarkup(<SimpleModal title="Reopen Task" inst={inst} confirmLabel="Reopen" confirmClass="bg-gray-600 hover:bg-gray-700" requireText placeholder="Explain why this task is being reopened…" onClose={() => {}} onConfirm={ok} initialText={t} initialError={e} />)],
  ];
  it.each(DIALOGS)("%s: the message is inside the dialog, the text is still in the box, and the button reads '%s' and can be pressed", (_name, label, render) => {
    const html = render(REASON, MESSAGE);
    // inside the dialog's white box, between the text box and the buttons
    const box = html.slice(html.indexOf('<div class="bg-white rounded-xl shadow-xl'));
    expect(box).toMatch(new RegExp(`<textarea[^>]*>${REASON.replace(/\./g, "\\.")}</textarea>`));
    expect(box).toContain(`<p role="alert" data-dialog-error="true" class="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">${MESSAGE}</p>`);
    expect(box.indexOf("</textarea>")).toBeLessThan(box.indexOf('role="alert"'));
    expect(box.indexOf('role="alert"')).toBeLessThan(box.indexOf(">Cancel</button>"));
    const confirm = box.slice(box.lastIndexOf("<button"));
    expect(confirm).toContain(`>${label}</button>`);
    expect(confirm).not.toContain('disabled=""'); // enabled (the word in its class is only the look it would have when disabled)
    expect(box).not.toMatch(/Skipping…|Marking…|Saving…/);
  });
  it.each(DIALOGS)("%s: a fresh dialog has no message, and its button is off until 10 characters are typed", (_name, label, render) => {
    const fresh = render();
    expect(fresh).not.toContain('role="alert"');
    expect(fresh.slice(fresh.lastIndexOf("<button"))).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*>${label}</button>`));
    const nine = render("123456789");
    expect(nine.slice(nine.lastIndexOf("<button"))).toContain('disabled=""');
  });
});

describe("how the two screens are wired", () => {
  const myTasks = read("../../components/tasks/MyTasksClient.tsx");
  const calendar = read("../../components/tasks/TaskCalendar.tsx");
  it("My Tasks: Skip and Mark as missed hand the server's answer to the dialog, and close and refresh only when it was saved", () => {
    for (const [fn, request, close] of [["handleMarkMissed", "requestMarkMissed(inst.id, reason)", "setMissedModalInst(null);"], ["handleSkip", "requestSkipTask(inst.id, reason)", "setSkipModalInst(null);"]]) {
      const body = myTasks.slice(myTasks.indexOf(`async function ${fn}(`), myTasks.indexOf("setActionId(null);", myTasks.indexOf(`async function ${fn}(`)));
      expect(body, fn).toContain(`return await saveTaskAction(() => ${request}, () => {`);
      expect(body.indexOf(close), fn).toBeGreaterThan(body.indexOf("saveTaskAction("));
      expect(body.indexOf("dispatchTaskAction();"), fn).toBeGreaterThan(body.indexOf(close));
      expect(body.indexOf("router.refresh()"), fn).toBeGreaterThan(body.indexOf("dispatchTaskAction();"));
      expect(body, fn).not.toContain("fetch(");
      expect(body, fn).not.toContain("setStartError");
    }
    // both dialogs use the guarded confirm, and show the message themselves
    expect(myTasks.split("void submitDialogOnce(sending, reason, onConfirm, { setBusy: setSubmitting, setError });").length - 1).toBe(2);
    expect(myTasks.split('<p role="alert" data-dialog-error').length - 1).toBe(2);
    expect(myTasks).toContain("onConfirm={(reason) => handleMarkMissed(missedModalInst, reason)}");
    expect(myTasks).toContain("onConfirm={(reason) => handleSkip(skipModalInst, reason)}");
  });
  it("day panel: Mark as missed, Skip, Mark done and Reopen all go through the one handler; the old one that left the message behind the dialog is gone", () => {
    expect(calendar).toContain("saveOrExplain(missedInst, () => requestMarkMissed(missedInst.id, r), () => setMissedInst(null))");
    expect(calendar).toContain("saveOrExplain(skipInst, () => requestSkipTask(skipInst.id, r), () => setSkipInst(null))");
    expect(calendar).toContain("saveOrExplain(reopenDoneInst, () => requestReopenDone(reopenDoneInst.id, r), () => setReopenDoneInst(null))");
    expect(calendar).not.toContain("doAction(");
    const save = calendar.slice(calendar.indexOf("async function saveOrExplain"), calendar.indexOf("async function handleReopen"));
    expect(save.indexOf("if (problem) return problem;")).toBeLessThan(save.indexOf("close();"));
    expect(save.indexOf("close();")).toBeLessThan(save.indexOf("dispatch(); startTransition(() => router.refresh()); onRefresh();"));
    expect(calendar).toContain("void submitDialogOnce(sending, text, onConfirm, { setBusy, setError }, requireText ? 10 : 0);");
  });
  it("saveTaskAction: a problem is handed back and nothing else happens; a success runs the 'saved' step once", async () => {
    const saved = vi.fn();
    expect(await saveTaskAction(async () => "It failed.", saved)).toBe("It failed.");
    expect(saved).not.toHaveBeenCalled();
    expect(await saveTaskAction(async () => null, saved)).toBeNull();
    expect(saved).toHaveBeenCalledTimes(1);
  });
  it("the routes were not touched, and neither was anything else shared", () => {
    for (const f of ["skip", "missed", "reopen", "complete", "start"]) expect(read(`../../app/api/task-instances/[id]/${f}/route.ts`), f).not.toContain("task-dialog-actions");
    for (const f of ["manual-task.ts", "task-completion.ts", "task-generator.ts", "window-tasks.ts", "task-reminders.ts", "task-escalation.ts"]) expect(read(`../${f}`), f).not.toContain("task-dialog-actions");
    expect(read("../../components/tasks/MyTasksBlock.tsx")).not.toContain("task-dialog-actions");
  });
});

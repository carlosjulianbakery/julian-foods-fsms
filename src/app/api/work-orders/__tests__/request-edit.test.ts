/**
 * Maintenance Work Orders: editing a request after it was opened. Real routes and server functions over
 * the in-memory database (the one the other work order tests use). Nothing here reaches a real database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../quality/__tests__/memdb"); return { prisma: makePrisma() }; });
vi.mock("@vercel/blob", () => ({ get: vi.fn(), del: vi.fn(), put: vi.fn() }));
vi.mock("@vercel/blob/client", () => ({ handleUpload: vi.fn() }));
vi.mock("@/lib/google-sheets-fetcher", () => ({ fetchSheetRows: vi.fn(async () => ({ rows: [] })), invalidateSheetCache: vi.fn() }));

import { getServerSession } from "next-auth";
import { db, resetDb, seed, table } from "../../quality/__tests__/memdb";
import { POST as CREATE } from "@/app/api/work-orders/route";
import { GET as READ, PATCH as SAVE } from "@/app/api/work-orders/[id]/route";
import { POST as ASSIGN } from "@/app/api/work-orders/[id]/assign/route";
import { POST as START } from "@/app/api/work-orders/[id]/start/route";
import { POST as COMPLETE } from "@/app/api/work-orders/[id]/complete/route";
import { POST as CANCEL } from "@/app/api/work-orders/[id]/cancel/route";
import { PATCH as EDIT, GET as EDIT_DUPLICATES } from "@/app/api/work-orders/[id]/request/route";
import { GET as PDF } from "@/app/api/work-orders/[id]/pdf/route";
import { GET as EXPORT } from "@/app/api/work-orders/export/route";
import { GET as NOTIFICATIONS } from "@/app/api/notifications/route";
import { notifyUser } from "@/lib/notify";
import { notificationHref, woNotificationKey } from "@/lib/work-orders";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const USERS: Json = {
  carlos: { name: "Carlos Gomory", role: "ADMIN" }, chris: { name: "Chris Pence", role: "ADMIN" }, hugo: { name: "Hugo Ayala", role: "SUPERVISOR" }, ivan: { name: "Ivan Diaz", role: "SUPERVISOR" },
  // No employee role exists in the app yet. These fixtures stand for one, to prove the "requester only" rules.
  emma: { name: "Emma Requester", role: "EMPLOYEE" }, eric: { name: "Eric Assignee", role: "EMPLOYEE" }, eve: { name: "Eve Unrelated", role: "EMPLOYEE" },
};
const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id]?.role ?? "SUPERVISOR", name: USERS[id]?.name ?? id, email: `${id}@example.com` } } : null);
const req = (method: string, body?: unknown, url = "http://localhost/api/work-orders") => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const call = async (r: Promise<Response>): Promise<[number, Json]> => { const res = await r; return [res.status, await res.json()]; };
const ctx = (id: string) => ({ params: { id } });
const row = (model: string, id: string) => table(model).find((r) => r.id === id)!;
const wo = (id: string) => row("workOrder", id);
const stamp = (id: string) => wo(id).updatedAt.toISOString();
const reqStamp = (id: string) => wo(id).requestUpdatedAt.toISOString();
const taskOf = (id: string) => row("ruleInstance", wo(id).taskInstanceId);
const audits = (id: string) => table("taskInstanceAudit").filter((a) => a.instanceId === wo(id).taskInstanceId);
const events = (id: string) => table("workOrderEvent").filter((e) => e.workOrderId === id);
const lastEvent = (id: string) => events(id)[events(id).length - 1];
const notes = () => table("notification");
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const state = () => JSON.stringify(Object.fromEntries(Object.entries(db.tables).filter(([, rows]) => rows.length > 0)));
const problemFields = (body: Json) => (body.problems as { field: string }[]).map((p) => p.field);

const REQUEST = { facility: "624", requestType: "machinery_equipment", equipmentId: "other", equipmentName: "Mixer 2", problem: "The belt slips under load.", priority: "medium", assigneeId: "eric" };
/** Opens a work order as `by` (default: Emma, a non-supervisor requester) for Eric. */
async function open(over: Json = {}, by = "emma") { as(by); const [status, body] = await call(CREATE(req("POST", { ...REQUEST, ...over }))); expect(status, JSON.stringify(body)).toBe(201); return body as { id: string; reference: string; dueDate: string }; }
const start = async (id: string, by = "eric") => { as(by); return call(START(req("POST", {}), ctx(id))); };
const STEP2 = { startDate: "2026-11-25", startTime: "08:00", stopTime: "09:30", repairedByKind: "internal", repairedByUserId: "eric", toolsAccounted: true, workDescription: "Replaced the belt.", completedDate: "2026-11-25", signatureName: "Eric Assignee" };
const complete = async (id: string, by = "eric") => { as(by); return call(COMPLETE(req("POST", { ...STEP2, expectedUpdatedAt: stamp(id) }), ctx(id))); };
const cancel = async (id: string, by = "emma") => { as(by); return call(CANCEL(req("POST", { reason: "No longer needed", expectedUpdatedAt: stamp(id) }), ctx(id))); };
/** Edits the request as whoever is signed in, with the request's current version unless one is given. */
const edit = (id: string, body: Json) => call(EDIT(req("PATCH", { expectedRequestUpdatedAt: reqStamp(id), ...body }), ctx(id)));
const read = async (id: string) => (await call(READ(req("GET"), ctx(id))))[1];

beforeEach(() => {
  vi.clearAllMocks();
  at("2026-11-25T18:00:00Z"); // Wednesday November 25, 2026, 10:00 AM Pacific
  resetDb();
  seed("user", [...Object.entries(USERS).map(([id, u], i) => ({ id, ...u, active: true, createdAt: new Date(Date.UTC(2026, 0, 1 + i)) })), { id: "old", name: "Olga Former", role: "SUPERVISOR", active: false }]);
  seed("facility", [{ id: "fac-jb", name: "Julian Bakery" }, { id: "fac-624", name: "624" }]);
  seed("workOrderEquipment", [
    { id: "eq-oven", facility: "624", name: "Oven 1", sortOrder: 1, retiredAt: null }, { id: "eq-old", facility: "624", name: "Old Slicer", sortOrder: 2, retiredAt: new Date("2026-11-01T00:00:00Z") },
    { id: "eq-jb", facility: "Julian Bakery", name: "Depositor", sortOrder: 1, retiredAt: null },
  ]);
  as("carlos");
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════
describe("who may edit the request", () => {
  it("401 without a session, 403 for a deactivated account; nothing is written", async () => {
    const { id } = await open();
    const before = state();
    for (const [who, expected] of [[null, 401], ["old", 403]] as const) {
      as(who);
      expect((await EDIT(req("PATCH", { problem: "x", expectedRequestUpdatedAt: reqStamp(id) }), ctx(id))).status).toBe(expected);
      expect((await EDIT_DUPLICATES(req("GET", undefined, "http://localhost/api/work-orders/x/request?equipmentName=Mixer"), ctx(id))).status).toBe(expected);
    }
    expect(state()).toBe(before);
  });

  it.each(["open", "in_progress"])("while %s: the requester and an admin may; the assignee, another supervisor and a stranger may not", async (status) => {
    const { id } = await open();
    if (status === "in_progress") await start(id);
    const before = state();
    as("eric"); // the assignee
    const [s1, b1] = await edit(id, { problem: "Changed by the assignee" });
    expect([s1, b1.error]).toEqual([403, "Only the person who requested this work order, or an admin, can edit the request."]);
    as("hugo"); // a supervisor who neither requested it nor is assigned: sees it, cannot edit it
    expect((await edit(id, { problem: "Changed by a supervisor" }))[0]).toBe(403);
    as("eve"); // unrelated: the work order does not exist for her
    expect((await edit(id, { problem: "Changed by a stranger" }))[0]).toBe(404);
    expect(state()).toBe(before);

    as("emma");
    expect((await edit(id, { problem: "The belt slips and squeals under load." }))[0]).toBe(200);
    as("carlos");
    expect((await edit(id, { requestType: "facility" }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ problem: "The belt slips and squeals under load.", requestType: "facility", status });
  });

  it("the page is told what this person may do (decided on the server)", async () => {
    const { id } = await open();
    const flags = async (who: string) => { as(who); const e = (await read(id)).requestEdit; return [e.allowed, e.priority, e.locked]; };
    expect(await flags("emma")).toEqual([true, false, false]);
    expect(await flags("carlos")).toEqual([true, true, false]);
    expect(await flags("eric")).toEqual([false, false, false]);
    expect(await flags("hugo")).toEqual([false, false, false]);
    await start(id); await complete(id);
    expect(await flags("emma")).toEqual([false, false, true]);
    expect(await flags("carlos")).toEqual([true, false, true]);
    as("carlos");
    expect((await read(id)).requestEdit.version).toBe(reqStamp(id));
  });

  it("the priority: an admin only, and only with a reason", async () => {
    const { id } = await open();
    as("emma");
    const [s1, b1] = await edit(id, { priority: "high" });
    expect([s1, b1.code, b1.error]).toEqual([403, "priority", "Only an admin can change the priority."]);
    // …even together with a field she may edit: the whole edit is refused, nothing is half-saved
    expect((await edit(id, { problem: "New text", priority: "high", reason: "It is urgent" }))[0]).toBe(403);
    expect(wo(id)).toMatchObject({ priority: "medium", problem: "The belt slips under load." });
    as("carlos");
    for (const reason of [undefined, "", "  ", "ok"]) {
      const [status, body] = await edit(id, { priority: "high", reason });
      expect(status, String(reason)).toBe(422);
      expect(body.problems).toEqual([{ field: "reason", message: "Reason: say why the priority is changing." }]);
    }
    expect(wo(id).priority).toBe("medium");
    expect((await edit(id, { priority: "high", reason: "The line is down" }))[0]).toBe(200);
    expect(wo(id).priority).toBe("high");
    // sending the same priority again is not a change, and needs no reason
    expect((await edit(id, { priority: "high" }))[1].code).toBe("no_change");
  });

  it("a non-admin needs no reason; an admin needs none either for the text of an open work order", async () => {
    const { id } = await open();
    as("emma"); expect((await edit(id, { problem: "Typo fixed." }))[0]).toBe(200);
    expect(lastEvent(id)).toMatchObject({ action: "request_edited", note: null, userName: "Emma Requester" });
    as("carlos"); expect((await edit(id, { problem: "Typo fixed again." }))[0]).toBe(200);
    expect(lastEvent(id)).toMatchObject({ action: "request_edited", note: null, userName: "Carlos Gomory" });
  });

  it.each([["completed", complete], ["cancelled", cancel]] as const)("once %s it is locked: only an admin corrects it, with a reason, and never the priority", async (status, close) => {
    const { id } = await open();
    await start(id);
    await close(id);
    expect(wo(id).status).toBe(status);
    const before = state();
    for (const who of ["emma", "eric", "hugo"]) {
      as(who);
      const [s, b] = await edit(id, { problem: "After the fact", reason: "a good reason" });
      expect([s, b.code], who).toEqual([403, "locked"]);
      expect(b.error, who).toMatch(/locked: only an admin can correct it, with a reason\.$/);
    }
    as("carlos");
    const [s1, b1] = await edit(id, { problem: "The belt slipped under load." });
    expect([s1, b1.problems]).toEqual([422, [{ field: "reason", message: "Reason: say why you are correcting this work order." }]]);
    const [s2, b2] = await edit(id, { priority: "low", reason: "It was never urgent" });
    expect([s2, b2.code]).toEqual([403, "priority"]);
    expect(state()).toBe(before);

    expect((await edit(id, { problem: "The belt slipped under load.", requestType: "facility", equipmentName: "Mixer 3", equipmentId: "other", reason: "Wrong mixer written down" }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ status, problem: "The belt slipped under load.", requestType: "facility", equipmentName: "Mixer 3", priority: "medium" });
    expect(lastEvent(id)).toMatchObject({ action: "corrected", note: "Wrong mixer written down", userName: "Carlos Gomory" });
  });

  it("the facility is never editable, not even by an admin", async () => {
    const { id } = await open();
    for (const who of ["emma", "carlos"]) {
      as(who);
      const [status, body] = await edit(id, { facility: "Julian Bakery", problem: "Moved" });
      expect(status, who).toBe(422);
      expect(body.problems, who).toEqual([{ field: "facility", message: "Facility: it cannot be changed. Cancel this work order and open a new one for the other facility." }]);
    }
    expect(wo(id)).toMatchObject({ facility: "624", problem: "The belt slips under load." });
    // sending the facility it already has changes nothing and is not an error
    as("emma");
    expect((await edit(id, { facility: "624", problem: "Same facility, new text." }))[0]).toBe(200);
    expect(wo(id).facility).toBe("624");
  });

  it("if the requester's account was deleted, only an admin can edit", async () => {
    const { id } = await open();
    wo(id).requestedById = null; // what the database does when the user row is deleted; the stored name stays
    as("emma"); expect((await edit(id, { problem: "I used to be the requester" }))[0]).toBe(404);
    as("hugo"); expect((await edit(id, { problem: "A supervisor" }))[0]).toBe(403);
    as("eric"); expect((await edit(id, { problem: "The assignee" }))[0]).toBe(403);
    as("carlos"); expect((await edit(id, { problem: "Fixed by an admin." }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ problem: "Fixed by an admin.", requestedByName: "Emma Requester" });
  });

  it("after a reassignment the requester still edits; the new assignee does not", async () => {
    const { id } = await open();
    as("emma"); await call(ASSIGN(req("POST", { assigneeId: "hugo", expectedUpdatedAt: stamp(id) }), ctx(id)));
    as("hugo"); expect((await edit(id, { problem: "I am the assignee now" }))[0]).toBe(403);
    as("eric"); expect((await edit(id, { problem: "I was the assignee" }))[0]).toBe(404);
    as("emma"); expect((await edit(id, { problem: "Still my request." }))[0]).toBe(200);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("each field", () => {
  it("the problem: old and new value in the change log; empty or too long is refused", async () => {
    const { id } = await open();
    as("emma");
    for (const problem of ["", "   ", "x".repeat(5001)]) expect(problemFields((await edit(id, { problem }))[1])).toEqual(["problem"]);
    const [status, body] = await edit(id, { problem: "  The belt slips and squeals.  " });
    expect([status, body.changed]).toEqual([200, 1]);
    expect(wo(id).problem).toBe("The belt slips and squeals.");
    expect(lastEvent(id).changes).toEqual([{ field: "problem", from: "The belt slips under load.", to: "The belt slips and squeals." }]);
    // the same text again is not a change
    const [s2, b2] = await edit(id, { problem: "The belt slips and squeals." });
    expect([s2, b2.code]).toEqual([409, "no_change"]);
    expect(events(id).filter((e) => e.action === "request_edited")).toHaveLength(1);
  });

  it("the request type", async () => {
    const { id } = await open();
    as("emma");
    expect(problemFields((await edit(id, { requestType: "plumbing" }))[1])).toEqual(["requestType"]);
    expect((await edit(id, { requestType: "facility" }))[0]).toBe(200);
    expect(lastEvent(id).changes).toEqual([{ field: "requestType", from: "machinery_equipment", to: "facility" }]);
  });

  it("the equipment: an item of this facility's list (its name is stored), or 'Other' typed by hand", async () => {
    const { id } = await open();
    as("emma");
    expect((await edit(id, { equipmentId: "eq-oven", equipmentName: "whatever the browser says" }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ equipmentId: "eq-oven", equipmentName: "Oven 1" });
    expect(lastEvent(id).changes).toEqual([{ field: "equipmentName", from: "Mixer 2", to: "Oven 1" }]);
    expect((await edit(id, { equipmentId: "other", equipmentName: "  Proofer   room " }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ equipmentId: null, equipmentName: "Proofer room" });
    expect(problemFields((await edit(id, { equipmentId: "other", equipmentName: " " }))[1])).toEqual(["equipmentName"]);
    expect(problemFields((await edit(id, { equipmentId: "other", equipmentName: "x".repeat(201) }))[1])).toEqual(["equipmentName"]);
  });

  it("a retired item, an unknown one or one of the other facility is refused; nothing is saved", async () => {
    const { id } = await open();
    as("emma");
    for (const equipmentId of ["eq-old", "nope", "eq-jb"]) {
      const [status, body] = await edit(id, { equipmentId, problem: "Should not be saved" });
      expect(status, equipmentId).toBe(422);
      expect(body.problems, equipmentId).toEqual([{ field: "equipmentName", message: "Equipment or area: that item is not in this facility's list any more. Choose another, or choose Other." }]);
    }
    expect(wo(id)).toMatchObject({ equipmentId: null, equipmentName: "Mixer 2", problem: "The belt slips under load." });
  });

  it("the item it already has may stay even if it was retired since", async () => {
    const { id } = await open({ equipmentId: "eq-oven", equipmentName: "" });
    row("workOrderEquipment", "eq-oven").retiredAt = new Date();
    row("workOrderEquipment", "eq-oven").name = "Oven 1 (old)";
    as("emma");
    // the edit form sends the item it has, unchanged, with the new text
    expect((await edit(id, { equipmentId: "eq-oven", problem: "The door seal is torn." }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ equipmentId: "eq-oven", equipmentName: "Oven 1", problem: "The door seal is torn." });
    expect(lastEvent(id).changes).toEqual([{ field: "problem", from: "The belt slips under load.", to: "The door seal is torn." }]);
  });

  it("the same name, now picked from the list instead of typed: saved, and said in the log", async () => {
    const { id } = await open({ equipmentName: "Oven 1" });
    as("emma");
    expect((await edit(id, { equipmentId: "eq-oven" }))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ equipmentId: "eq-oven", equipmentName: "Oven 1" });
    expect(lastEvent(id).changes).toEqual([{ field: "equipmentSource", from: "Typed by hand", to: "From the list" }]);
  });

  it("several fields at once are one change-log entry with every field", async () => {
    const { id } = await open();
    as("carlos");
    const [status, body] = await edit(id, { problem: "The motor overheats.", requestType: "facility", equipmentId: "eq-oven", priority: "low", reason: "Reported on the wrong machine; not urgent" });
    expect([status, body.changed]).toEqual([200, 5]);
    expect(lastEvent(id)).toMatchObject({ action: "priority_changed", note: "Reported on the wrong machine; not urgent" });
    expect(Object.fromEntries((lastEvent(id).changes as Json[]).map((c) => [c.field, [c.from, c.to]]))).toEqual({
      requestType: ["machinery_equipment", "facility"], equipmentName: ["Mixer 2", "Oven 1"], problem: ["The belt slips under load.", "The motor overheats."], priority: ["medium", "low"], dueDate: ["2026-12-02", "2026-12-25"],
    });
  });

  it("the duplicate warning is asked again for the new equipment, with the order itself left out; it never blocks", async () => {
    const mine = await open({ equipmentName: "Mixer 2" });
    const other = await open({ equipmentId: "eq-oven", equipmentName: "" }, "hugo");
    as("emma");
    const dup = async (query: string) => (await call(EDIT_DUPLICATES(req("GET", undefined, `http://localhost/api/work-orders/x/request?${query}`), ctx(mine.id))))[1].duplicates.map((d: Json) => d.reference);
    expect(await dup("equipmentName=Mixer%202")).toEqual([]); // only itself has it
    expect(await dup("equipmentId=eq-oven")).toEqual([other.reference]);
    expect(await dup("equipmentName=oven%201")).toEqual([other.reference]);
    // and the edit goes through all the same
    expect((await edit(mine.id, { equipmentId: "eq-oven" }))[0]).toBe(200);
    as("hugo");
    expect((await call(EDIT_DUPLICATES(req("GET", undefined, "http://localhost/api/work-orders/x/request?equipmentId=eq-oven"), ctx(other.id))))[1].duplicates.map((d: Json) => d.reference)).toEqual([mine.reference]);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the task follows the request", () => {
  it("the label is rewritten on the SAME task row, its history is kept, and an 'updated' line is added", async () => {
    const { id, reference } = await open();
    const taskId = wo(id).taskInstanceId;
    expect(taskOf(id).label).toBe(`${reference}: Mixer 2 — The belt slips under load.`);
    await start(id);
    as("emma");
    await edit(id, { equipmentId: "eq-oven", problem: "The door seal is torn." });
    expect(wo(id).taskInstanceId).toBe(taskId);
    expect(table("ruleInstance")).toHaveLength(1);
    expect(taskOf(id)).toMatchObject({ id: taskId, label: `${reference}: Oven 1 — The door seal is torn.`, status: "IN_PROGRESS", ownerUserId: "eric" });
    expect(audits(id).map((a) => a.action)).toEqual(["created", "started", "updated"]);
    expect(audits(id)[2]).toMatchObject({ userId: "emma", note: `${reference} edited: label updated` });
  });

  it("an edit that does not touch the label or the due date leaves the task and its history alone", async () => {
    const { id } = await open();
    const before = JSON.stringify([taskOf(id), audits(id)]);
    as("emma"); await edit(id, { requestType: "facility" });
    expect(JSON.stringify([taskOf(id), audits(id)])).toBe(before);
  });

  it("labels start with the unique reference, so two work orders edited to the very same text never collide on rule + due date + label", async () => {
    const a = await open();
    const b = await open({ equipmentName: "Slicer", problem: "Blade is dull." });
    as("emma");
    expect((await edit(b.id, { equipmentId: "other", equipmentName: "Mixer 2", problem: "The belt slips under load." }))[0]).toBe(200);
    const [ta, tb] = [taskOf(a.id), taskOf(b.id)];
    expect([ta.ruleId, day(ta.dueDate)]).toEqual([tb.ruleId, day(tb.dueDate)]);
    expect(ta.label).toBe(`${a.reference}: Mixer 2 — The belt slips under load.`);
    expect(tb.label).toBe(`${b.reference}: Mixer 2 — The belt slips under load.`);
    expect(new Set(table("ruleInstance").map((t) => `${t.ruleId}|${day(t.dueDate)}|${t.label}`)).size).toBe(2);
  });

  it("a finished task is never touched: correcting a completed work order changes the order, not its Done task", async () => {
    const { id, reference } = await open();
    await start(id); await complete(id);
    const before = JSON.stringify([taskOf(id), audits(id)]);
    expect(taskOf(id).status).toBe("DONE");
    as("carlos");
    expect((await edit(id, { equipmentId: "eq-oven", problem: "It was the oven.", reason: "Wrong machine written down" }))[0]).toBe(200);
    expect(wo(id).equipmentName).toBe("Oven 1");
    expect(JSON.stringify([taskOf(id), audits(id)])).toBe(before);
    expect(taskOf(id).label).toBe(`${reference}: Mixer 2 — The belt slips under load.`);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("changing the priority moves the due date", () => {
  // The work order is requested on 11/25/2026 (Pacific). Days: High +0, Medium +7, Low +30, counted from that day,
  // but never earlier than the day of the change.
  it.each([
    ["medium", "high", "2026-11-25T19:00:00Z", "2026-11-25", "DUE_TODAY"], // same day
    ["medium", "low", "2026-11-25T19:00:00Z", "2026-12-25", "UPCOMING"],
    ["high", "medium", "2026-11-25T19:00:00Z", "2026-12-02", "UPCOMING"],
    ["high", "low", "2026-11-26T19:00:00Z", "2026-12-25", "UPCOMING"],
    ["low", "medium", "2026-11-28T19:00:00Z", "2026-12-02", "UPCOMING"],
    ["low", "high", "2026-11-28T19:00:00Z", "2026-11-28", "DUE_TODAY"], // three days later: due the day of the change, not 11/25
    // a week later: due today, never last week. The due date was already 12/02, so the task row is not touched here
    // (it reads Upcoming only because no nightly job ran in this test; the job is what marks it Due today)
    ["medium", "high", "2026-12-02T19:00:00Z", "2026-12-02", "UPCOMING"],
    ["low", "medium", "2026-12-02T19:00:00Z", "2026-12-02", "DUE_TODAY"], // request day + 7 is exactly today
    ["low", "medium", "2026-12-10T19:00:00Z", "2026-12-10", "DUE_TODAY"], // request day + 7 is already past: today
    ["low", "high", "2026-12-26T19:00:00Z", "2026-12-26", "DUE_TODAY"], // overdue Low raised to High: today
  ])("%s → %s on %s: due %s, task %s", async (from, to, when, due, taskStatus) => {
    const { id } = await open({ priority: from });
    at(when);
    as("carlos");
    const [status, body] = await edit(id, { priority: to, reason: "Re-prioritised with production" });
    expect(status, JSON.stringify(body)).toBe(200);
    expect([wo(id).priority, day(wo(id).dueDate)]).toEqual([to, due]);
    expect([day(taskOf(id).dueDate), taskOf(id).status]).toEqual([due, taskStatus]);
    expect(table("ruleInstance")).toHaveLength(1);
  });

  it("an overdue task whose priority is lowered: the due date moves forward and the task is Upcoming again", async () => {
    const { id, reference } = await open({ priority: "medium" }); // due 12/02
    at("2026-12-05T18:00:00Z");
    taskOf(id).status = "OVERDUE"; // what the nightly job set on 12/03
    as("carlos");
    expect((await edit(id, { priority: "low", reason: "Waiting for a part" }))[0]).toBe(200);
    expect([day(wo(id).dueDate), day(taskOf(id).dueDate), taskOf(id).status]).toEqual(["2026-12-25", "2026-12-25", "UPCOMING"]);
    expect(audits(id).pop()).toMatchObject({ action: "updated", userId: "carlos", note: `${reference} edited: due date 12/02/2026 → 12/25/2026 (priority Medium → Low)` });
    expect(lastEvent(id)).toMatchObject({ action: "priority_changed", note: "Waiting for a part" });
    expect(lastEvent(id).changes).toEqual([{ field: "priority", from: "medium", to: "low" }, { field: "dueDate", from: "2026-12-02", to: "2026-12-25" }]);
  });

  it("an overdue task raised to High is due today, not overdue since last week", async () => {
    const { id } = await open({ priority: "medium" }); // requested 11/25, due 12/02
    at("2026-12-05T18:00:00Z");
    taskOf(id).status = "OVERDUE";
    as("carlos");
    await edit(id, { priority: "high", reason: "It broke completely" });
    expect([day(wo(id).dueDate), taskOf(id).status]).toEqual(["2026-12-05", "DUE_TODAY"]);
  });

  it("a task someone is working on stays In progress; only its due date moves", async () => {
    const { id } = await open({ priority: "medium" });
    await start(id);
    as("carlos");
    await edit(id, { priority: "low", reason: "Part on order" });
    expect([taskOf(id).status, day(taskOf(id).dueDate), wo(id).status]).toEqual(["IN_PROGRESS", "2026-12-25", "in_progress"]);
    await edit(id, { priority: "high", reason: "Part arrived" });
    expect([taskOf(id).status, day(taskOf(id).dueDate)]).toEqual(["IN_PROGRESS", "2026-11-25"]);
  });

  it("a priority change that leaves the due date where it is says so only for the priority", async () => {
    const { id } = await open({ priority: "medium" }); // due 12/02
    at("2026-12-02T19:00:00Z");
    as("carlos");
    await edit(id, { priority: "high", reason: "Needed today" }); // max(11/25, 12/02) = 12/02: unchanged
    expect(lastEvent(id).changes).toEqual([{ field: "priority", from: "medium", to: "high" }]);
    expect(audits(id).map((a) => a.action)).toEqual(["created"]); // the task did not change
  });

  it("the late flag is judged against the new due date when the work is completed", async () => {
    const { id } = await open({ priority: "high" }); // due 11/25
    as("carlos"); await edit(id, { priority: "medium", reason: "Not urgent after all" }); // due 12/02
    at("2026-11-30T18:00:00Z");
    await start(id); await complete(id);
    expect(taskOf(id)).toMatchObject({ status: "DONE", completedLate: false });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("two separate versions: the request, and Step 2", () => {
  it("editing the request does not make the assignee's Step 2 save stale", async () => {
    const { id } = await open();
    await start(id);
    const step2Version = stamp(id); // what the assignee's page holds while he types
    at("2026-11-25T18:05:00Z");
    as("emma");
    expect((await edit(id, { problem: "The belt slips and squeals." }))[0]).toBe(200);
    expect(stamp(id)).toBe(step2Version); // untouched by the edit
    at("2026-11-25T18:10:00Z");
    as("eric");
    const [status, body] = await call(SAVE(req("PATCH", { workDescription: "Tightened the belt.", expectedUpdatedAt: step2Version }), ctx(id)));
    expect([status, body.changed]).toEqual([200, 1]);
    expect(wo(id)).toMatchObject({ problem: "The belt slips and squeals.", workDescription: "Tightened the belt." });
    // …and he can complete it from that same page, with what he typed
    const [s2] = await call(COMPLETE(req("POST", { ...STEP2, workDescription: "Tightened the belt.", expectedUpdatedAt: stamp(id) }), ctx(id)));
    expect(s2).toBe(200);
  });

  it("a Step 2 save does not make an edit of the request stale", async () => {
    const { id } = await open();
    await start(id);
    const requestVersion = reqStamp(id); // what the requester's page holds while she types
    at("2026-11-25T18:05:00Z");
    as("eric");
    expect((await call(SAVE(req("PATCH", { workDescription: "Looking at it.", expectedUpdatedAt: stamp(id) }), ctx(id))))[0]).toBe(200);
    expect(reqStamp(id)).toBe(requestVersion); // untouched by the Step 2 save
    at("2026-11-25T18:10:00Z");
    as("emma");
    expect((await call(EDIT(req("PATCH", { problem: "It also squeals.", expectedRequestUpdatedAt: requestVersion }), ctx(id))))[0]).toBe(200);
    expect(wo(id)).toMatchObject({ problem: "It also squeals.", workDescription: "Looking at it." });
  });

  it("two edits of the request from the same version: the second is refused (409), and nothing of it is saved", async () => {
    const { id } = await open();
    const version = reqStamp(id);
    as("carlos"); expect((await call(EDIT(req("PATCH", { problem: "Admin's wording.", expectedRequestUpdatedAt: version }), ctx(id))))[0]).toBe(200);
    as("emma");
    const [status, body] = await call(EDIT(req("PATCH", { problem: "Requester's wording.", expectedRequestUpdatedAt: version }), ctx(id)));
    expect([status, body.code]).toEqual([409, "request_conflict"]);
    expect(wo(id).problem).toBe("Admin's wording.");
    expect(reqStamp(id)).not.toBe(version);
    expect((await call(EDIT(req("PATCH", { problem: "No version sent." }), ctx(id))))[0]).toBe(400);
  });

  it("a work order completed while the requester was typing: her edit is refused as locked, not half-applied", async () => {
    const { id } = await open();
    await start(id);
    const version = reqStamp(id);
    await complete(id);
    as("emma");
    const [status, body] = await call(EDIT(req("PATCH", { problem: "Too late.", expectedRequestUpdatedAt: version }), ctx(id)));
    expect([status, body.code]).toEqual([403, "locked"]);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("telling the assignee", () => {
  const updated = () => notes().filter((n) => n.type === "WORK_ORDER_UPDATED");

  it("a priority change (and the due date that moves with it): the assignee is told once, with a link to the work order", async () => {
    const { id, reference } = await open();
    as("carlos");
    await edit(id, { priority: "high", reason: "The line is down" });
    expect(updated()).toHaveLength(1);
    expect(updated()[0]).toMatchObject({
      userId: "eric", type: "WORK_ORDER_UPDATED", title: `${reference} updated`, instanceId: wo(id).taskInstanceId,
      body: "Priority: Medium → High. Due date: 12/02/2026 → 11/25/2026. Changed by Carlos Gomory.", dedupeKey: `WORK_ORDER_UPDATED:${id}:${lastEvent(id).id}`,
    });
    expect(notificationHref(updated()[0] as never)).toBe(`/dashboard/work-orders/${id}`);
    as("eric");
    const bell = ((await (await NOTIFICATIONS()).json()) as Json[]).map((x) => [x.type, notificationHref(x as never)]);
    expect(bell).toContainEqual(["WORK_ORDER_UPDATED", `/dashboard/work-orders/${id}`]);
    for (const who of ["emma", "carlos", "hugo"]) { as(who); expect(((await (await NOTIFICATIONS()).json()) as Json[]).filter((x) => x.type === "WORK_ORDER_UPDATED"), who).toEqual([]); }
  });

  it("an equipment change by the requester: the assignee is told", async () => {
    const { id } = await open();
    as("emma");
    await edit(id, { equipmentId: "eq-oven" });
    expect(updated().map((n) => [n.userId, n.body])).toEqual([["eric", "Equipment or area: Mixer 2 → Oven 1. Changed by Emma Requester."]]);
  });

  it("an edit of the problem text only, or of the request type only: nobody is notified", async () => {
    const { id } = await open();
    as("emma");
    await edit(id, { problem: "Typo fixed." });
    await edit(id, { requestType: "facility" });
    as("carlos");
    await edit(id, { problem: "Typo fixed again.", requestType: "machinery_equipment" });
    expect(updated()).toEqual([]);
  });

  it("never the person who made the edit: an admin who is the assignee, or a requester assigned to her own order", async () => {
    const mine = await open({ assigneeId: "carlos" }, "emma");
    as("carlos");
    await edit(mine.id, { priority: "high", equipmentId: "eq-oven", reason: "Doing it now" });
    const own = await open({ assigneeId: "emma" }, "emma");
    as("emma");
    await edit(own.id, { equipmentId: "eq-oven" });
    expect(updated()).toEqual([]);
  });

  it("a priority change that leaves the due date alone still tells the assignee about the priority", async () => {
    const { id } = await open({ priority: "medium" });
    at("2026-12-02T19:00:00Z");
    as("carlos");
    await edit(id, { priority: "high", reason: "Needed today" });
    expect(updated().map((n) => n.body)).toEqual(["Priority: Medium → High. Changed by Carlos Gomory."]);
  });

  it("each edit is its own notification; a retry of the same one never duplicates", async () => {
    const { id } = await open();
    as("carlos");
    await edit(id, { priority: "high", reason: "Urgent" });
    await edit(id, { priority: "low", reason: "Not urgent after all" });
    expect(updated()).toHaveLength(2);
    expect(new Set(updated().map((n) => n.dedupeKey)).size).toBe(2);
    const first = updated()[0];
    for (let i = 0; i < 3; i++) await notifyUser({ userId: "eric", type: "WORK_ORDER_UPDATED", title: "again", body: "again", dedupeKey: first.dedupeKey });
    expect(updated()).toHaveLength(2);
    expect(woNotificationKey("WORK_ORDER_UPDATED", id, "ev-1")).toBe(`WORK_ORDER_UPDATED:${id}:ev-1`);
  });

  it("a refused edit notifies nobody", async () => {
    const { id } = await open();
    as("emma"); await edit(id, { priority: "high" });
    as("carlos"); await edit(id, { priority: "high" }); // no reason
    as("carlos"); await edit(id, { equipmentId: "eq-old" });
    expect(updated()).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the PDF and the CSV after an edit", () => {
  it("the PDF shows the current values, and its change log has each edit with the old value, the new value and the reason", async () => {
    const { id, reference } = await open();
    as("emma"); at("2026-11-25T19:00:00Z");
    await edit(id, { problem: "The belt slips and squeals.", equipmentId: "eq-oven" });
    as("carlos"); at("2026-11-25T20:00:00Z");
    await edit(id, { priority: "high", reason: "The line is down" });
    await start(id); await complete(id);
    as("carlos"); at("2026-11-26T18:00:00Z");
    await edit(id, { requestType: "facility", reason: "It was a facility request" });
    const [status, out] = await call(PDF(req("GET"), ctx(id)));
    expect(status).toBe(200);
    const text = (out.html as string).replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
    for (const part of [
      reference, "Equipment or area Oven 1", "Description of the problem The belt slips and squeals.", "Request type Facility", "High (same day)",
      "Request edited", "Problem: The belt slips under load. → The belt slips and", "Equipment or area: Mixer 2 → Oven 1",
      "Priority changed", "Priority: Medium → High", "Due date: 12/02/2026 → 11/25/2026", "The line is down",
      "Corrected by an admin", "Request type: Machinery / Equipment → Facility", "It was a facility request", "Emma Requester", "Carlos Gomory",
    ]) expect(text, part).toContain(part);
  });

  it("the CSV has the current values", async () => {
    const { id, reference } = await open();
    as("carlos");
    await edit(id, { problem: "The motor overheats.", equipmentId: "eq-oven", requestType: "facility", priority: "low", reason: "Not urgent" });
    const res = await EXPORT(new NextRequest("http://localhost/api/work-orders/export"));
    const lines = (await res.text()).split("\r\n");
    const line = lines.find((l) => l.startsWith(reference))!;
    expect(line).toContain(`${reference},624,Facility,Oven 1,The motor overheats.,Low,Open,12/25/2026,No,Emma Requester`);
    expect(wo(id).problem).toBe("The motor overheats.");
  });
});

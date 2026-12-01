/**
 * Shipping Form: the real routes, pages and server functions over the in-memory database (the same one
 * the Quality and Work Order tests use). Nothing here reaches a real database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { existsSync } from "fs";
import { resolve } from "path";
import { NextRequest } from "next/server";

const nav = vi.hoisted(() => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("next/navigation", () => ({ redirect: nav.redirect, useRouter: () => ({ refresh() {}, push() {}, replace() {} }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../quality/__tests__/memdb"); return { prisma: makePrisma() }; });

import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { db, resetDb, seed, table } from "../../quality/__tests__/memdb";
import { GET as LIST, POST as CREATE } from "@/app/api/shipping/route";
import { GET as READ, PATCH as SAVE, DELETE as DISCARD } from "@/app/api/shipping/[id]/route";
import { POST as SUBMIT } from "@/app/api/shipping/[id]/submit/route";
import { POST as CORRECT } from "@/app/api/shipping/[id]/correct/route";
import { POST as VOID } from "@/app/api/shipping/[id]/void/route";
import { GET as OPTIONS } from "@/app/api/shipping/options/route";
import { GET as DUPLICATES } from "@/app/api/shipping/duplicates/route";
import { GET as CARRIERS, POST as ADD_CARRIER } from "@/app/api/shipping/carriers/route";
import { PATCH as EDIT_CARRIER } from "@/app/api/shipping/carriers/[id]/route";
import ShippingPage from "@/app/(dashboard)/dashboard/shipping/page";
import ShipmentPage from "@/app/(dashboard)/dashboard/shipping/[id]/page";
import CarriersPage from "@/app/(dashboard)/dashboard/shipping/carriers/page";
import { QUALITY_NEXT_NUMBER_SQL } from "@/lib/quality-sql";
import { CHECK_FIELDS } from "@/lib/shipping";
import { TASK_FORM_REGISTRY, getFormKeyOptions } from "@/lib/task-form-registry";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const USERS: Json = {
  carlos: { name: "Carlos Gomory", role: "ADMIN" }, chris: { name: "Chris Pence", role: "ADMIN" }, hugo: { name: "Hugo Ayala", role: "SUPERVISOR" }, ivan: { name: "Ivan Diaz", role: "SUPERVISOR" },
  // No employee role exists in the app yet. This fixture stands for one, to prove "any signed-in user".
  emma: { name: "Emma Employee", role: "EMPLOYEE" },
};
const as = (id: string | null) => session.mockResolvedValue(id ? { user: { id, role: USERS[id]?.role ?? "SUPERVISOR", name: USERS[id]?.name ?? id, email: `${id}@example.com` } } : null);
const URL0 = "http://localhost/api/shipping";
const req = (method: string, body?: unknown, url = URL0) => new NextRequest(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const call = async (r: Promise<Response>): Promise<[number, Json]> => { const res = await r; return [res.status, await res.json()]; };
const ctx = (id: string) => ({ params: { id } });
const rec = (id: string) => table("shippingRecord").find((r) => r.id === id)!;
const stamp = (id: string) => rec(id).updatedAt.toISOString();
const events = (id: string) => table("shippingEvent").filter((e) => e.recordId === id);
// Tables that hold nothing are left out: merely looking into an empty table is not a write
const state = () => JSON.stringify(Object.fromEntries(Object.entries(db.tables).filter(([, rows]) => rows.length > 0)));

const TICKED = Object.fromEntries(CHECK_FIELDS.map((f) => [f, true]));
/** A shipment with nothing to explain: every box ticked, Room Temperature, full PO. */
const FULL: Json = {
  dateShipped: "2026-12-01", carrierId: "other", carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77", employeeName: "Hugo Ayala",
  ...TICKED, transportType: "room_temperature", temperatureF: null, poStatus: "full", notes: "", explanation: "",
};
async function draft(by = "hugo") { as(by); const [status, body] = await call(CREATE()); expect([200, 201], JSON.stringify(body)).toContain(status); return body.id as string; }
const save = (id: string, body: Json) => call(SAVE(req("PATCH", { expectedUpdatedAt: stamp(id), ...body }), ctx(id)));
const submit = (id: string, body: Json = {}) => call(SUBMIT(req("POST", { expectedUpdatedAt: stamp(id), ...body }), ctx(id)));
const correct = (id: string, body: Json) => call(CORRECT(req("POST", { expectedUpdatedAt: stamp(id), ...body }), ctx(id)));
const voidIt = (id: string, reason: unknown = "Entered twice by mistake") => call(VOID(req("POST", { reason, expectedUpdatedAt: stamp(id) }), ctx(id)));
const read = (id: string) => call(READ(req("GET"), ctx(id)));
const list = (query = "") => call(LIST(req("GET", undefined, `${URL0}${query ? `?${query}` : ""}`)));
/** Starts a draft as `by` and submits it with FULL plus `over`. */
async function shipped(over: Json = {}, by = "hugo") {
  const id = await draft(by);
  const [status, body] = await submit(id, { ...FULL, ...over });
  expect(status, JSON.stringify(body)).toBe(200);
  return { id, reference: body.reference as string };
}
const problemFields = (body: Json) => (body.problems as { field: string }[]).map((p) => p.field);

beforeEach(() => {
  vi.clearAllMocks();
  at("2026-12-01T18:00:00Z"); // Tuesday December 1, 2026, 10:00 AM Pacific
  resetDb();
  seed("user", [...Object.entries(USERS).map(([id, u]) => ({ id, ...u, active: true })), { id: "old", name: "Olga Former", role: "SUPERVISOR", active: false }]);
  as("hugo");
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════
describe("who may use each route", () => {
  const routes = (draftId: string, sentId: string, carrierId: string): [string, () => Promise<Response>][] => [
    ["GET list", () => LIST(req("GET"))], ["POST new", () => CREATE()], ["GET record", () => READ(req("GET"), ctx(sentId))],
    ["PATCH save", () => SAVE(req("PATCH", { notes: "x", expectedUpdatedAt: stamp(draftId) }), ctx(draftId))], ["DELETE discard", () => DISCARD(req("DELETE"), ctx(draftId))],
    ["POST submit", () => SUBMIT(req("POST", { ...FULL, expectedUpdatedAt: stamp(draftId) }), ctx(draftId))],
    ["POST correct", () => CORRECT(req("POST", { notes: "y", reason: "typo", expectedUpdatedAt: stamp(sentId) }), ctx(sentId))],
    ["POST void", () => VOID(req("POST", { reason: "mistake", expectedUpdatedAt: stamp(sentId) }), ctx(sentId))],
    ["GET options", () => OPTIONS()], ["GET duplicates", () => DUPLICATES(req("GET", undefined, `${URL0}/duplicates?invoice=INV-1001`))],
    ["GET carriers", () => CARRIERS()], ["POST carrier", () => ADD_CARRIER(req("POST", { name: "UPS" }))], ["PATCH carrier", () => EDIT_CARRIER(req("PATCH", { name: "UPS Freight" }), ctx(carrierId))],
  ];
  async function setup() {
    const sent = await shipped();
    const draftId = await draft("hugo");
    await save(draftId, { customerName: "Half done" });
    seed("shippingCarrier", [{ id: "car-1", name: "Old Dominion", sortOrder: 1, retiredAt: null }]);
    return routes(draftId, sent.id, "car-1");
  }

  it("every route: 401 without a session, and nothing is written", async () => {
    const all = await setup();
    const before = state();
    as(null);
    for (const [name, run] of all) {
      const res = await run();
      expect(res.status, name).toBe(401);
    }
    expect(state()).toBe(before);
  });

  it("an account that is no longer active: 403 everywhere, and nothing is written", async () => {
    const all = await setup();
    const before = state();
    as("old");
    for (const [name, run] of all) expect((await run()).status, name).toBe(403);
    expect(state()).toBe(before);
  });

  it.each(["carlos", "hugo", "emma"])("%s (any role) can start a shipment, edit a draft someone else started, submit it and see every shipment", async (who) => {
    const mine = await draft(who);
    expect(rec(mine).createdById).toBe(who);
    const theirs = await draft("ivan");
    as(who);
    expect((await save(theirs, { customerName: "Edited by someone else" }))[0]).toBe(200);
    expect(rec(theirs).customerName).toBe("Edited by someone else");
    const [status, body] = await submit(theirs, FULL);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(rec(theirs)).toMatchObject({ status: "submitted", submittedById: who, submittedByName: USERS[who].name, createdById: "ivan" });
    await shipped({ invoiceNumber: "INV-2" }, "chris");
    as(who);
    const [, listed] = await list();
    expect(listed.records.map((r: Json) => r.reference).sort()).toEqual(["SHIP-2026-001", "SHIP-2026-002"]);
    expect((await read(theirs))[0]).toBe(200);
  });

  it("discard: only the person who started the draft, or an admin", async () => {
    const id = await draft("hugo");
    for (const who of ["ivan", "emma"]) { as(who); const [status, body] = await call(DISCARD(req("DELETE"), ctx(id))); expect(status, who).toBe(403); expect(body.error).toMatch(/started this draft, or an admin/); }
    expect(rec(id)).toBeTruthy();
    as("hugo");
    expect((await call(DISCARD(req("DELETE"), ctx(id))))[0]).toBe(200);
    const other = await draft("emma");
    as("carlos");
    expect((await call(DISCARD(req("DELETE"), ctx(other))))[0]).toBe(200);
    expect(table("shippingRecord")).toHaveLength(0);
  });

  it("correct and void: admins only", async () => {
    const { id } = await shipped();
    const before = state();
    for (const who of ["hugo", "ivan", "emma"]) {
      as(who);
      expect((await correct(id, { notes: "changed", reason: "because" }))[0], who).toBe(403);
      expect((await voidIt(id))[0], who).toBe(403);
      const [, got] = await read(id);
      expect(got.can, who).toMatchObject({ correct: false, void: false });
    }
    expect(state()).toBe(before);
    as("chris");
    expect((await read(id))[1].can).toMatchObject({ correct: true, void: true, edit: false, submit: false, discard: false });
    expect((await correct(id, { notes: "changed", reason: "because" }))[0]).toBe(200);
    expect((await voidIt(id))[0]).toBe(200);
  });

  it("the carrier list: supervisors and admins; anyone else is refused", async () => {
    as("emma");
    expect((await call(CARRIERS()))[0]).toBe(403);
    expect((await call(ADD_CARRIER(req("POST", { name: "UPS" }))))[0]).toBe(403);
    seed("shippingCarrier", [{ id: "car-1", name: "Old Dominion", sortOrder: 1, retiredAt: null }]);
    expect((await call(EDIT_CARRIER(req("PATCH", { retired: true }), ctx("car-1"))))[0]).toBe(403);
    expect(table("shippingCarrier")[0].retiredAt).toBeNull();
    for (const who of ["hugo", "carlos"]) {
      as(who);
      expect((await call(CARRIERS()))[0], who).toBe(200);
      expect((await call(ADD_CARRIER(req("POST", { name: `Carrier of ${who}` }))))[0], who).toBe(201);
    }
    // …but everyone gets the carriers in use on the form
    as("emma");
    expect((await call(OPTIONS()))[1].carriers.map((c: Json) => c.name)).toEqual(["Old Dominion", "Carrier of hugo", "Carrier of carlos"]);
  });

  it("the pages: sent to the login without a session; the carrier page only for supervisors and admins; none is under /dashboard/admin", async () => {
    as(null);
    await expect(ShippingPage()).rejects.toThrow("REDIRECT /login");
    await expect(ShipmentPage({ params: { id: "x" } })).rejects.toThrow("REDIRECT /login");
    await expect(CarriersPage()).rejects.toThrow("REDIRECT /login");
    as("emma");
    await expect(CarriersPage()).rejects.toThrow("REDIRECT /dashboard/shipping");
    expect(await ShippingPage()).toBeTruthy();
    expect(await ShipmentPage({ params: { id: "x" } })).toBeTruthy();
    as("hugo");
    expect(await CarriersPage()).toBeTruthy();
    expect(existsSync(resolve(__dirname, "../../../(dashboard)/dashboard/shipping/page.tsx"))).toBe(true);
    expect(existsSync(resolve(__dirname, "../../../(dashboard)/dashboard/admin/shipping"))).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("drafts", () => {
  it("'New shipment' creates a draft on the server: no reference, dated today (Pacific), with the person's name", async () => {
    at("2026-12-02T03:30:00Z"); // still December 1 in Pacific time (7:30 PM)
    as("hugo");
    const [status, body] = await call(CREATE());
    expect(status).toBe(201);
    expect(body.reopened).toBe(false);
    const r = rec(body.id);
    expect(r).toMatchObject({ status: "draft", reference: null, employeeName: "Hugo Ayala", createdById: "hugo", createdByName: "Hugo Ayala", uncheckedCount: 10, temperatureUnit: "F" });
    expect(r.dateShipped.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(events(body.id).map((e) => e.action)).toEqual(["created"]);
    expect(db.counters).toEqual({});
  });

  it("many drafts exist together, all with a NULL reference", async () => {
    const a = await draft("hugo");
    await save(a, { customerName: "First" });
    const b = await draft("hugo");
    await save(b, { customerName: "Second" });
    const c = await draft("ivan");
    const d = await draft("emma");
    expect(new Set([a, b, c, d]).size).toBe(4);
    expect(table("shippingRecord").map((r) => r.reference)).toEqual([null, null, null, null]);
    expect(table("shippingRecord").every((r) => r.status === "draft")).toBe(true);
  });

  it("an untouched empty draft of the same person is reopened instead of creating another, and freshened to today", async () => {
    as("hugo");
    const [s1, first] = await call(CREATE());
    at("2026-12-03T18:00:00Z"); // two days later
    const [s2, second] = await call(CREATE());
    expect([s1, s2]).toEqual([201, 200]);
    expect(second).toEqual({ id: first.id, reopened: true });
    expect(table("shippingRecord")).toHaveLength(1);
    expect(rec(first.id).dateShipped.toISOString().slice(0, 10)).toBe("2026-12-03");
    expect(rec(first.id).createdAt.toISOString()).toBe("2026-12-03T18:00:00.000Z");
    // Once something was saved on it, it is no longer "untouched": the next one is new
    await save(first.id, { customerName: "Acme" });
    const [s3, third] = await call(CREATE());
    expect(s3).toBe(201);
    expect(third.id).not.toBe(first.id);
    // Someone else's untouched draft is theirs, not mine
    as("ivan");
    const [s4, fourth] = await call(CREATE());
    expect(s4).toBe(201);
    expect([first.id, third.id]).not.toContain(fourth.id);
  });

  it("autosave stores what was typed and what follows from it", async () => {
    const id = await draft();
    at("2026-12-01T18:00:05Z");
    const [status, body] = await save(id, { customerName: "  Acme   Foods ", invoiceNumber: "INV-9", vehicleClean: true, transportType: "refrigerated", temperatureF: "43.5", poStatus: "partial" });
    expect(status).toBe(200);
    expect(body.updatedAt).toBe(rec(id).updatedAt.toISOString());
    expect(rec(id)).toMatchObject({
      customerName: "Acme Foods", invoiceNumber: "INV-9", vehicleClean: true, transportType: "refrigerated", temperatureF: 43.5, temperatureLimitF: 41, temperatureOutOfRange: true, uncheckedCount: 9,
      needsAttention: true, poStatus: "partial", status: "draft", reference: null, updatedById: "hugo",
    });
    // Saving the same again changes nothing and keeps the version
    const version = stamp(id);
    expect((await save(id, { customerName: "Acme Foods" }))[1]).toEqual({ updatedAt: version, changed: 0 });
  });

  it("a stale save is refused with 409 and the latest version; nothing of it is stored", async () => {
    const id = await draft("hugo");
    const stale = stamp(id);
    as("ivan");
    at("2026-12-01T18:01:00Z");
    expect((await save(id, { customerName: "Ivan's customer" }))[0]).toBe(200);
    as("hugo");
    const [status, body] = await call(SAVE(req("PATCH", { customerName: "Hugo's customer", expectedUpdatedAt: stale }), ctx(id)));
    expect(status).toBe(409);
    expect(body.code).toBe("conflict");
    expect(body.record).toMatchObject({ id, customerName: "Ivan's customer", updatedAt: stamp(id) });
    expect(rec(id).customerName).toBe("Ivan's customer");
    // A save that does not say which version it started from is refused too
    expect((await call(SAVE(req("PATCH", { customerName: "x" }), ctx(id))))[0]).toBe(400);
    // The log says that someone else took the draft up (once), not every value typed
    expect(events(id).map((e) => [e.action, e.userName])).toEqual([["created", "Hugo Ayala"], ["draft_edited", "Ivan Diaz"]]);
  });

  it("the carrier: from the list (its name is stored), or 'Other' typed by hand; a retired carrier is refused", async () => {
    seed("shippingCarrier", [{ id: "car-1", name: "Old Dominion", sortOrder: 1, retiredAt: null }, { id: "car-2", name: "Gone Freight", sortOrder: 2, retiredAt: new Date() }]);
    const id = await draft();
    await save(id, { carrierId: "car-1", carrierName: "whatever the browser says" });
    expect(rec(id)).toMatchObject({ carrierId: "car-1", carrierName: "Old Dominion" });
    await save(id, { carrierId: "other", carrierName: "Local courier" });
    expect(rec(id)).toMatchObject({ carrierId: null, carrierName: "Local courier" });
    const [status, body] = await save(id, { carrierId: "car-2" });
    expect(status).toBe(422);
    expect(problemFields(body)).toEqual(["carrierName"]);
    expect(rec(id).carrierName).toBe("Local courier");
  });

  it("a temperature that is not a number is refused in plain words and nothing is saved", async () => {
    const id = await draft();
    await save(id, { transportType: "frozen" });
    for (const bad of ["cold", "41,5", "4 1", "38.55", "1e2"]) {
      const [status, body] = await save(id, { temperatureF: bad, customerName: "Should not be saved" });
      expect(status, bad).toBe(422);
      expect(body.problems[0].message, bad).toBe("Temperature: enter a number in °F with one decimal at most, for example 38 or 38.5.");
    }
    expect(rec(id)).toMatchObject({ temperatureF: null, customerName: "" });
  });

  it("switching to Room Temperature clears the reading and its limit", async () => {
    const id = await draft();
    await save(id, { transportType: "frozen", temperatureF: 5 });
    expect(rec(id)).toMatchObject({ temperatureF: 5, temperatureLimitF: 0, temperatureOutOfRange: true });
    await save(id, { transportType: "room_temperature" });
    expect(rec(id)).toMatchObject({ transportType: "room_temperature", temperatureF: null, temperatureLimitF: null, temperatureOutOfRange: false });
    // Even if the browser sends a reading with Room Temperature, none is kept
    await save(id, { transportType: "room_temperature", temperatureF: 70 });
    expect(rec(id).temperatureF).toBeNull();
  });

  it("discard really deletes the draft and its log lines; a submitted shipment cannot be discarded", async () => {
    const id = await draft("hugo");
    await save(id, { customerName: "Never mind" });
    const [status] = await call(DISCARD(req("DELETE"), ctx(id)));
    expect(status).toBe(200);
    expect(table("shippingRecord")).toHaveLength(0);
    expect(table("shippingEvent")).toHaveLength(0);
    expect((await read(id))[0]).toBe(404);
    const sent = await shipped();
    as("carlos");
    const [s2, body] = await call(DISCARD(req("DELETE"), ctx(sent.id)));
    expect(s2).toBe(409);
    expect(body.code).toBe("locked");
    expect(rec(sent.id).status).toBe("submitted");
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the reference: given at submit", () => {
  it("SHIP-YYYY-NNN in order of submission; a refused submit uses no number; other numbering is left alone", async () => {
    Object.assign(db.counters, { "WO-2026": 4, "CI-2026": 2, "CAPA-2026": 1 });
    const a = await draft("hugo");
    await save(a, { customerName: "Started first" });
    const b = await draft("ivan");
    // The one started second is submitted first: it gets 001
    expect((await submit(b, FULL))[1].reference).toBe("SHIP-2026-001");
    // A submit that is refused takes no number
    as("hugo");
    expect((await submit(a, { ...FULL, customerName: "" }))[0]).toBe(422);
    expect(db.counters["SHIP-2026"]).toBe(1);
    expect(rec(a).reference).toBeNull();
    const [, second] = await submit(a, FULL);
    expect(second).toMatchObject({ id: a, reference: "SHIP-2026-002", status: "submitted" });
    expect((await shipped({ invoiceNumber: "INV-3" }, "emma")).reference).toBe("SHIP-2026-003");
    expect(db.counters).toEqual({ "WO-2026": 4, "CI-2026": 2, "CAPA-2026": 1, "SHIP-2026": 3 });
    // The next work order number is the one it would have been
    const next = await (prisma as unknown as { $queryRawUnsafe: (sql: string, kind: string, year: number) => Promise<{ lastNumber: number }[]> }).$queryRawUnsafe(QUALITY_NEXT_NUMBER_SQL, "WO", 2026);
    expect(next[0].lastNumber).toBe(5);
  });

  it("the year is the Pacific year at the moment of submitting, also around midnight on New Year's Eve", async () => {
    at("2027-01-01T07:30:00Z"); // December 31, 2026, 11:30 PM Pacific
    expect((await shipped({ dateShipped: "2026-12-31" })).reference).toBe("SHIP-2026-001");
    at("2027-01-01T08:30:00Z"); // January 1, 2027, 12:30 AM Pacific
    expect((await shipped({ dateShipped: "2026-12-31", invoiceNumber: "INV-B" })).reference).toBe("SHIP-2027-001");
    expect((await shipped({ dateShipped: "2027-01-01", invoiceNumber: "INV-C" })).reference).toBe("SHIP-2027-002");
    expect(db.counters).toEqual({ "SHIP-2026": 1, "SHIP-2027": 2 });
  });

  it("the submit stamps who and when, locks the record, and logs every value as submitted", async () => {
    const id = await draft("hugo");
    as("emma");
    at("2026-12-01T19:15:00Z");
    const [status] = await submit(id, { ...FULL, employeeName: "Hugo A." });
    expect(status).toBe(200);
    expect(rec(id)).toMatchObject({ reference: "SHIP-2026-001", status: "submitted", submittedById: "emma", submittedByName: "Emma Employee", employeeName: "Hugo A.", createdById: "hugo", uncheckedCount: 0, needsAttention: false });
    expect(rec(id).submittedAt.toISOString()).toBe("2026-12-01T19:15:00.000Z");
    const event = events(id).find((e) => e.action === "submitted")!;
    expect(event).toMatchObject({ reference: "SHIP-2026-001", userId: "emma", userName: "Emma Employee" });
    const logged = Object.fromEntries((event.changes as Json[]).map((c) => [c.field, c.to]));
    expect(logged).toMatchObject({ reference: "SHIP-2026-001", status: "submitted", customerName: "Acme Foods", invoiceNumber: "INV-1001", carrierName: "FedEx Freight", vehicleClean: true, docReleased: true, transportType: "room_temperature", poStatus: "full", dateShipped: "2026-12-01" });
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("what a submit needs", () => {
  it.each([
    ["dateShipped", { dateShipped: null }], ["carrierName", { carrierId: "other", carrierName: "" }], ["customerName", { customerName: "  " }], ["invoiceNumber", { invoiceNumber: "" }],
    ["employeeName", { employeeName: "" }], ["transportType", { transportType: null }], ["poStatus", { poStatus: null }],
  ])("%s is required", async (field, over) => {
    const id = await draft();
    const [status, body] = await submit(id, { ...FULL, ...over });
    expect(status).toBe(422);
    expect(problemFields(body)).toEqual([field]);
    expect(rec(id)).toMatchObject({ status: "draft", reference: null });
    expect(db.counters).toEqual({});
  });

  it("the customer PO number is optional", async () => {
    expect((await shipped({ customerPo: "" })).reference).toBe("SHIP-2026-001");
  });

  it("a date in the future is refused; today (Pacific) is fine", async () => {
    at("2026-12-02T03:30:00Z"); // December 1, 7:30 PM Pacific — the UTC date is already the 2nd
    const id = await draft();
    const [status, body] = await submit(id, { ...FULL, dateShipped: "2026-12-02" });
    expect(status).toBe(422);
    expect(body.problems[0]).toEqual({ field: "dateShipped", message: "Date shipped: it cannot be in the future (today is 12/01/2026)." });
    expect((await submit(id, { ...FULL, dateShipped: "2026-12-01" }))[0]).toBe(200);
  });

  it.each(CHECK_FIELDS)("box %s not ticked: refused without an explanation, accepted with one — it never blocks", async (field) => {
    const id = await draft();
    const [status, body] = await submit(id, { ...FULL, [field]: false });
    expect(status).toBe(422);
    expect(problemFields(body)).toEqual(["explanation"]);
    expect(body.problems[0].message).toMatch(/1 box is not ticked/);
    const [ok, done] = await submit(id, { ...FULL, [field]: false, explanation: "The driver had no paperwork with him." });
    expect(ok).toBe(200);
    expect(done.reference).toBe("SHIP-2026-001");
    expect(rec(id)).toMatchObject({ [field]: false, uncheckedCount: 1, needsAttention: true, explanation: "The driver had no paperwork with him." });
  });

  it("an explanation typed for a box that is ticked after all is not kept", async () => {
    const id = await draft();
    await save(id, { ...FULL, vehicleClean: false, explanation: "Dusty floor" });
    await submit(id, { vehicleClean: true });
    expect(rec(id)).toMatchObject({ status: "submitted", uncheckedCount: 0, needsAttention: false, explanation: "" });
  });

  it("Refrigerated or Frozen without a reading is refused", async () => {
    for (const transportType of ["refrigerated", "frozen"]) {
      const id = await draft();
      const [status, body] = await submit(id, { ...FULL, transportType, temperatureF: "" });
      expect(status, transportType).toBe(422);
      expect(problemFields(body), transportType).toEqual(["temperatureF"]);
      await call(DISCARD(req("DELETE"), ctx(id)));
    }
  });

  it("a temperature that is not a number is refused at submit too", async () => {
    const id = await draft();
    const [status, body] = await submit(id, { ...FULL, transportType: "refrigerated", temperatureF: "cold" });
    expect(status).toBe(422);
    expect(problemFields(body)).toEqual(["temperatureF"]);
    expect(rec(id).status).toBe("draft");
  });

  it.each([
    ["refrigerated", 41, 41, 41, false], ["refrigerated", "41.0", 41, 41, false], ["refrigerated", 41.1, 41.1, 41, true], ["refrigerated", "38.5", 38.5, 41, false], ["refrigerated", -2, -2, 41, false],
    ["frozen", 0, 0, 0, false], ["frozen", "0.0", 0, 0, false], ["frozen", 0.1, 0.1, 0, true], ["frozen", "-2", -2, 0, false], ["frozen", "-0", 0, 0, false],
  ])("%s at %s°F: stored as %s with limit %s, out of range = %s", async (transportType, typed, stored, limit, out) => {
    const id = await draft();
    const [status, body] = await submit(id, { ...FULL, transportType, temperatureF: typed });
    if (out) {
      // Above the limit: a warning that asks for an explanation, never a block
      expect(status).toBe(422);
      expect(problemFields(body)).toEqual(["explanation"]);
      expect(body.problems[0].message).toMatch(new RegExp(`the temperature is above ${limit}°F`));
      expect((await submit(id, { ...FULL, transportType, temperatureF: typed, explanation: "Reefer unit was just switched on." }))[0]).toBe(200);
    } else expect(status, JSON.stringify(body)).toBe(200);
    expect(rec(id)).toMatchObject({ status: "submitted", temperatureF: stored, temperatureUnit: "F", temperatureLimitF: limit, temperatureOutOfRange: out, needsAttention: out });
    expect(Object.is(rec(id).temperatureF, -0)).toBe(false);
  });

  it("a partial PO needs the Notes; with them it is submitted and flagged", async () => {
    const id = await draft();
    const [status, body] = await submit(id, { ...FULL, poStatus: "partial", notes: " " });
    expect(status).toBe(422);
    expect(problemFields(body)).toEqual(["notes"]);
    expect((await submit(id, { ...FULL, poStatus: "partial", notes: "6 of 10 pallets; the rest on Friday." }))[0]).toBe(200);
    expect(rec(id)).toMatchObject({ poStatus: "partial", needsAttention: true, uncheckedCount: 0, explanation: "" });
  });

  it("a stale submit is refused (409) and takes no number", async () => {
    const id = await draft("hugo");
    const stale = stamp(id);
    as("ivan");
    at("2026-12-01T18:02:00Z");
    await save(id, { ...FULL, customerName: "Changed by Ivan" });
    as("hugo");
    const [status, body] = await call(SUBMIT(req("POST", { ...FULL, expectedUpdatedAt: stale }), ctx(id)));
    expect(status).toBe(409);
    expect(body.code).toBe("conflict");
    expect(rec(id)).toMatchObject({ status: "draft", reference: null, customerName: "Changed by Ivan" });
    expect(db.counters).toEqual({});
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("a submitted shipment is locked", () => {
  it("the draft routes refuse it: no save, no second submit, no discard — for anyone, admins included", async () => {
    const { id } = await shipped();
    const before = state();
    for (const who of ["hugo", "carlos"]) {
      as(who);
      const [s1, b1] = await save(id, { customerName: "Changed after the fact" });
      expect([s1, b1.code], who).toEqual([409, "locked"]);
      const [s2, b2] = await submit(id, FULL);
      expect([s2, b2.code], who).toEqual([409, "locked"]);
      expect((await call(DISCARD(req("DELETE"), ctx(id))))[0], who).toBe(409);
    }
    expect(state()).toBe(before);
  });

  it("an admin corrects it with a reason: the log shows each old and new value, and what follows is worked out again", async () => {
    const { id } = await shipped();
    as("carlos");
    at("2026-12-02T17:00:00Z");
    // Without a reason: refused
    for (const reason of [undefined, "", " a "]) {
      const [status, body] = await correct(id, { customerName: "Acme Foods Inc.", reason });
      expect(status).toBe(422);
      expect(problemFields(body)).toEqual(["reason"]);
    }
    expect(rec(id).customerName).toBe("Acme Foods");
    // Unticking a box in a correction needs the explanation, like a submit
    expect(problemFields((await correct(id, { docCoa: false, reason: "The COA was not in the envelope" }))[1])).toEqual(["explanation"]);
    const [status, body] = await correct(id, { customerName: "Acme Foods Inc.", docCoa: false, explanation: "COA sent by email the next day.", transportType: "refrigerated", temperatureF: "44", reason: "Wrong customer name; COA and temperature recorded late" });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(rec(id)).toMatchObject({
      status: "submitted", reference: "SHIP-2026-001", customerName: "Acme Foods Inc.", docCoa: false, uncheckedCount: 1, temperatureF: 44, temperatureLimitF: 41, temperatureOutOfRange: true, needsAttention: true,
      correctedById: "carlos", submittedById: "hugo",
    });
    expect(rec(id).correctedAt.toISOString()).toBe("2026-12-02T17:00:00.000Z");
    const event = events(id).find((e) => e.action === "corrected")!;
    expect(event).toMatchObject({ userName: "Carlos Gomory", note: "Wrong customer name; COA and temperature recorded late", reference: "SHIP-2026-001" });
    const changes = Object.fromEntries((event.changes as Json[]).map((c) => [c.field, [c.from, c.to]]));
    expect(changes).toMatchObject({
      customerName: ["Acme Foods", "Acme Foods Inc."], docCoa: [true, false], explanation: [null, "COA sent by email the next day."], transportType: ["room_temperature", "refrigerated"], temperatureF: [null, "44"],
      temperatureLimitF: [null, "41"], temperatureOutOfRange: [false, true], uncheckedCount: ["0", "1"], needsAttention: [false, true],
    });
    // Corrected back: nothing needs attention any more, and the explanation goes with it
    at("2026-12-02T18:00:00Z");
    expect((await correct(id, { docCoa: true, temperatureF: 40, reason: "COA found; reading was 40" }))[0]).toBe(200);
    expect(rec(id)).toMatchObject({ uncheckedCount: 0, temperatureOutOfRange: false, needsAttention: false, explanation: "" });
    // 41 and 41.0 are the same reading: nothing to correct
    await correct(id, { temperatureF: 41, reason: "Reading was 41" });
    const [same, why] = await correct(id, { temperatureF: "41.0", reason: "Same value typed differently" });
    expect([same, why.code]).toEqual([409, "no_change"]);
    expect(events(id).filter((e) => e.action === "corrected")).toHaveLength(3);
  });

  it("a correction follows the submit rules and the stale check", async () => {
    const { id } = await shipped();
    as("carlos");
    expect(problemFields((await correct(id, { invoiceNumber: "", reason: "testing" }))[1])).toEqual(["invoiceNumber"]);
    expect(problemFields((await correct(id, { dateShipped: "2026-12-25", reason: "testing" }))[1])).toEqual(["dateShipped"]);
    expect(problemFields((await correct(id, { poStatus: "partial", reason: "testing" }))[1])).toEqual(["notes"]);
    const stale = stamp(id);
    at("2026-12-01T18:05:00Z");
    await correct(id, { notes: "First correction", reason: "adding a note" });
    const [status, body] = await call(CORRECT(req("POST", { notes: "Second", reason: "from an old page", expectedUpdatedAt: stale }), ctx(id)));
    expect([status, body.code]).toEqual([409, "conflict"]);
    expect(rec(id).notes).toBe("First correction");
    // A draft is not corrected; it is filled in
    const d = await draft("carlos");
    expect((await correct(d, { notes: "x", reason: "testing" }))[0]).toBe(409);
  });

  it("void: an admin, with a reason; the record stays, read-only, and cannot be corrected or voided again", async () => {
    const { id } = await shipped();
    as("carlos");
    for (const reason of ["", "  ", 5]) expect((await voidIt(id, reason))[0]).toBe(422);
    expect(rec(id).status).toBe("submitted");
    at("2026-12-03T17:00:00Z");
    expect((await voidIt(id, "Entered twice by mistake"))[0]).toBe(200);
    expect(rec(id)).toMatchObject({ status: "void", reference: "SHIP-2026-001", voidedById: "carlos", voidReason: "Entered twice by mistake", customerName: "Acme Foods" });
    expect(events(id).find((e) => e.action === "voided")).toMatchObject({ note: "Entered twice by mistake", userName: "Carlos Gomory" });
    expect((await voidIt(id))[0]).toBe(409);
    expect((await correct(id, { notes: "x", reason: "testing" }))[0]).toBe(409);
    expect((await save(id, { notes: "x" }))[0]).toBe(409);
    expect((await call(DISCARD(req("DELETE"), ctx(id))))[0]).toBe(409);
    const [, got] = await read(id);
    expect(got.record.status).toBe("void");
    expect(got.can).toEqual({ edit: false, submit: false, discard: false, correct: false, void: false });
    // A draft is discarded, never voided
    const d = await draft("carlos");
    expect((await voidIt(d))[0]).toBe(409);
    expect(table("shippingRecord")).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("customer suggestions and the duplicate-invoice warning", () => {
  it("suggestions: one per customer whatever the capitals or spaces, in the most recent spelling; drafts and void shipments do not count", async () => {
    await shipped({ customerName: "acme foods", invoiceNumber: "A-1" });
    at("2026-12-01T18:10:00Z");
    await shipped({ customerName: "ACME  Foods", invoiceNumber: "A-2" });
    at("2026-12-01T18:20:00Z");
    await shipped({ customerName: "Acme Foods", invoiceNumber: "A-3" });
    await shipped({ customerName: "Zeta Market", invoiceNumber: "Z-1" });
    const gone = await shipped({ customerName: "Voided Customer", invoiceNumber: "V-1" });
    as("carlos");
    await voidIt(gone.id);
    const d = await draft("ivan");
    await save(d, { customerName: "Only In A Draft" });
    as("emma");
    expect((await call(OPTIONS()))[1].customers).toEqual(["Acme Foods", "Zeta Market"]);
    // The most recent spelling wins, whichever it is
    at("2026-12-01T18:30:00Z");
    await shipped({ customerName: "ACME FOODS", invoiceNumber: "A-4" });
    expect((await call(OPTIONS()))[1].customers).toEqual(["ACME FOODS", "Zeta Market"]);
  });

  it("the same invoice number on another shipment is a warning, never a block — drafts included, void ones not", async () => {
    const first = await shipped({ invoiceNumber: "INV-500" });
    const d = await draft("ivan");
    expect((await read(d))[1].duplicates).toEqual([]);
    await save(d, { invoiceNumber: " inv-500 " });
    const [, got] = await read(d);
    expect(got.duplicates).toEqual([{ id: first.id, reference: "SHIP-2026-001", status: "submitted", dateShipped: "2026-12-01", customerName: "Acme Foods" }]);
    // The form asks while the number is being typed
    const [, asked] = await call(DUPLICATES(req("GET", undefined, `${URL0}/duplicates?invoice=I%20NV-500%20&except=${d}`)));
    expect(asked.duplicates.map((x: Json) => x.reference)).toEqual(["SHIP-2026-001"]);
    // …and the other way round, someone's draft in progress shows on the submitted one
    expect((await read(first.id))[1].duplicates).toEqual([{ id: d, reference: null, status: "draft", dateShipped: "2026-12-01", customerName: "" }]);
    // It still submits
    expect((await submit(d, { ...FULL, invoiceNumber: "INV-500" }))[0]).toBe(200);
    // Nothing about duplicates is stored
    expect(Object.keys(rec(d)).filter((k) => /dup/i.test(k))).toEqual([]);
    as("carlos");
    await voidIt(first.id);
    expect((await read(d))[1].duplicates).toEqual([]);
  });

  it("after an admin corrects an invoice number, the warning appears on BOTH records", async () => {
    const a = await shipped({ invoiceNumber: "INV-700" });
    const b = await shipped({ invoiceNumber: "INV-701" });
    expect((await read(a.id))[1].duplicates).toEqual([]);
    expect((await read(b.id))[1].duplicates).toEqual([]);
    as("carlos");
    expect((await correct(b.id, { invoiceNumber: "inv-700", reason: "Typed the wrong invoice number" }))[0]).toBe(200);
    expect((await read(a.id))[1].duplicates.map((x: Json) => x.reference)).toEqual(["SHIP-2026-002"]);
    expect((await read(b.id))[1].duplicates.map((x: Json) => x.reference)).toEqual(["SHIP-2026-001"]);
    // Corrected again to its own number: the warning is gone from both
    await correct(b.id, { invoiceNumber: "INV-701", reason: "It was right the first time" });
    expect((await read(a.id))[1].duplicates).toEqual([]);
    expect((await read(b.id))[1].duplicates).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the list: filtered on the server", () => {
  const row = (id: string, over: Json): Json => ({
    id, reference: `SHIP-2026-${id.padStart(3, "0")}`, status: "submitted", dateShipped: new Date("2026-11-20T00:00:00Z"), carrierId: null, carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: `INV-${id}`,
    customerPo: "", employeeName: "Hugo Ayala", notes: "", transportType: "room_temperature", temperatureF: null, temperatureLimitF: null, temperatureOutOfRange: false, poStatus: "full", uncheckedCount: 0, explanation: "",
    needsAttention: false, createdById: "hugo", createdByName: "Hugo Ayala", submittedAt: new Date("2026-11-20T20:00:00Z"), ...over,
  });
  const refs = (body: Json) => body.records.map((r: Json) => r.reference);

  beforeEach(() => {
    seed("shippingRecord", [
      row("1", { dateShipped: new Date("2026-11-30T00:00:00Z"), customerName: "Acme Foods", customerPo: "PO-8812" }),
      row("2", { dateShipped: new Date("2026-11-10T00:00:00Z"), customerName: "Zeta Market", carrierName: "Old Dominion", needsAttention: true, uncheckedCount: 2 }),
      row("3", { dateShipped: new Date("2026-09-02T00:00:00Z"), customerName: "Borealis Co-op" }), // exactly 90 days before December 1
      row("4", { dateShipped: new Date("2026-09-01T00:00:00Z"), customerName: "Older Than Ninety" }), // 91 days
      row("5", { dateShipped: new Date("2026-11-25T00:00:00Z"), customerName: "Voided Inc", status: "void", needsAttention: true, poStatus: "partial" }),
      row("6", { dateShipped: new Date("2026-11-28T00:00:00Z"), customerName: "Hot Truck LLC", needsAttention: true, temperatureOutOfRange: true, transportType: "refrigerated", temperatureF: 45, temperatureLimitF: 41 }),
      { ...row("d1", { reference: null, status: "draft", dateShipped: new Date("2026-06-01T00:00:00Z"), customerName: "Old Draft Customer", submittedAt: null, needsAttention: true, uncheckedCount: 10, createdById: "ivan", createdByName: "Ivan Diaz" }), createdAt: new Date("2026-06-01T18:00:00Z") },
    ]);
  });

  it("by default: the last 90 days by date shipped, newest first, with every status; drafts are listed apart, however old", async () => {
    const [status, body] = await list();
    expect(status).toBe(200);
    expect(refs(body)).toEqual(["SHIP-2026-001", "SHIP-2026-006", "SHIP-2026-005", "SHIP-2026-002", "SHIP-2026-003"]);
    expect(body).toMatchObject({ total: 5, page: 1, pages: 1, pageSize: 50, today: "2026-12-01", range: { from: "2026-09-02", to: null, defaultDays: 90, isDefault: true } });
    expect(body.drafts.map((d: Json) => [d.id, d.reference, d.createdByName])).toEqual([["d1", null, "Ivan Diaz"]]);
    // The flags come with each row
    expect(body.records.find((r: Json) => r.reference === "SHIP-2026-006")).toMatchObject({ temperatureOutOfRange: true, needsAttention: true });
  });

  it("a wider date range brings back older shipments; a narrower one cuts", async () => {
    expect(refs((await list("from=2026-01-01"))[1])).toContain("SHIP-2026-004");
    expect(refs((await list("from=2026-11-20&to=2026-11-28"))[1])).toEqual(["SHIP-2026-006", "SHIP-2026-005"]);
    expect((await list("from=2026-11-20&to=2026-11-28"))[1].range).toMatchObject({ from: "2026-11-20", to: "2026-11-28", isDefault: false });
    // A date that is not a date is ignored, not trusted
    expect((await list("from=yesterday"))[1].range.from).toBe("2026-09-02");
  });

  it("search finds the customer, the invoice number, the PO and the reference, whatever the capitals", async () => {
    expect(refs((await list("q=zeta"))[1])).toEqual(["SHIP-2026-002"]);
    expect(refs((await list("q=inv-6"))[1])).toEqual(["SHIP-2026-006"]);
    expect(refs((await list("q=po-88"))[1])).toEqual(["SHIP-2026-001"]);
    expect(refs((await list("q=ship-2026-003"))[1])).toEqual(["SHIP-2026-003"]);
    expect(refs((await list("q=nothing-like-this"))[1])).toEqual([]);
    // It applies to drafts too
    expect((await list("q=old%20draft"))[1].drafts).toHaveLength(1);
    expect((await list("q=zeta"))[1].drafts).toHaveLength(0);
  });

  it("carrier, status and 'needs attention'", async () => {
    expect(refs((await list("carrier=old%20dominion"))[1])).toEqual(["SHIP-2026-002"]);
    const [, onlyVoid] = await list("status=void");
    expect(refs(onlyVoid)).toEqual(["SHIP-2026-005"]);
    expect(onlyVoid.drafts).toEqual([]);
    const [, onlyDrafts] = await list("status=draft");
    expect(refs(onlyDrafts)).toEqual([]);
    expect(onlyDrafts.drafts).toHaveLength(1);
    expect(refs((await list("status=submitted"))[1])).not.toContain("SHIP-2026-005");
    // Needs attention: not ticked, partial PO or temperature out of range — of shipments that were submitted; drafts are unfinished, not flagged
    const [, flagged] = await list("attention=1");
    expect(refs(flagged)).toEqual(["SHIP-2026-006", "SHIP-2026-005", "SHIP-2026-002"]);
    expect(flagged.drafts).toEqual([]);
    expect(refs((await list("attention=1&status=submitted"))[1])).toEqual(["SHIP-2026-006", "SHIP-2026-002"]);
    // An unknown status is ignored
    expect((await list("status=everything"))[1].total).toBe(5);
  });

  it("a page at a time: 50 per page, newest first across the pages", async () => {
    resetDb();
    seed("user", Object.entries(USERS).map(([id, u]) => ({ id, ...u, active: true })));
    seed("shippingRecord", Array.from({ length: 120 }, (_, i) => row(String(i + 1), { dateShipped: new Date(Date.UTC(2026, 10, 1 + (i % 30))), submittedAt: new Date(Date.UTC(2026, 10, 1 + (i % 30), 12, 0, i)) })));
    const [, p1] = await list();
    const [, p2] = await list("page=2");
    const [, p3] = await list("page=3");
    expect([p1.records.length, p2.records.length, p3.records.length]).toEqual([50, 50, 20]);
    expect(p1).toMatchObject({ total: 120, page: 1, pages: 3 });
    const all = [...p1.records, ...p2.records, ...p3.records];
    expect(new Set(all.map((r: Json) => r.id)).size).toBe(120);
    expect(all.map((r: Json) => r.dateShipped)).toEqual([...all.map((r: Json) => r.dateShipped)].sort().reverse());
    // A page past the end gives the last one
    expect((await list("page=99"))[1].page).toBe(3);
  });

  it("a draft says whether the person looking may discard it", async () => {
    as("ivan");
    expect((await list())[1].drafts[0].canDiscard).toBe(true);
    as("hugo");
    expect((await list())[1].drafts[0].canDiscard).toBe(false);
    as("carlos");
    expect((await list())[1].drafts[0].canDiscard).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("the carrier list", () => {
  it("starts empty, so the form offers only 'Other'; carriers are added, renamed, retired and brought back, never deleted", async () => {
    as("hugo");
    expect((await call(CARRIERS()))[1]).toEqual({ items: [] });
    expect((await call(OPTIONS()))[1].carriers).toEqual([]);
    const [s1, a] = await call(ADD_CARRIER(req("POST", { name: "  Old   Dominion " })));
    expect(s1).toBe(201);
    await call(ADD_CARRIER(req("POST", { name: "FedEx Freight" })));
    expect((await call(ADD_CARRIER(req("POST", { name: "old dominion" }))))[0]).toBe(409);
    for (const name of ["", "   ", "Other", "x".repeat(201)]) expect((await call(ADD_CARRIER(req("POST", { name }))))[0], name).toBe(422);
    expect((await call(EDIT_CARRIER(req("PATCH", { name: "Old Dominion Freight Line" }), ctx(a.id))))[0]).toBe(200);
    expect((await call(EDIT_CARRIER(req("PATCH", { retired: true }), ctx(a.id))))[0]).toBe(200);
    expect((await call(OPTIONS()))[1].carriers.map((c: Json) => c.name)).toEqual(["FedEx Freight"]);
    expect((await call(CARRIERS()))[1].items.map((c: Json) => [c.name, !!c.retiredAt])).toEqual([["Old Dominion Freight Line", true], ["FedEx Freight", false]]);
    expect((await call(EDIT_CARRIER(req("PATCH", { retired: false }), ctx(a.id))))[0]).toBe(200);
    expect((await call(EDIT_CARRIER(req("PATCH", { name: "x" }), ctx("nope"))))[0]).toBe(404);
    expect(table("shippingCarrier")).toHaveLength(2);
  });

  it("a shipment keeps the carrier name it was shipped with, even after the carrier is renamed or retired", async () => {
    seed("shippingCarrier", [{ id: "car-1", name: "Old Dominion", sortOrder: 1, retiredAt: null }]);
    const { id } = await shipped({ carrierId: "car-1", carrierName: "" });
    expect(rec(id)).toMatchObject({ carrierId: "car-1", carrierName: "Old Dominion" });
    await call(EDIT_CARRIER(req("PATCH", { name: "ODFL", retired: true }), ctx("car-1")));
    expect((await read(id))[1].record.carrierName).toBe("Old Dominion");
    // An admin correcting something else does not lose it either
    as("carlos");
    expect((await correct(id, { carrierId: "car-1", notes: "Added a note", reason: "note" }))[0]).toBe(200);
    expect(rec(id).carrierName).toBe("Old Dominion");
  });
});

// ════════════════════════════════════════════════════════════════════════════════
describe("no task, no rule", () => {
  it("the form is not in the task form registry, so it is not offered when creating a Task Rule", () => {
    expect(Object.keys(TASK_FORM_REGISTRY).filter((k) => /ship/i.test(k))).toEqual([]);
    expect(getFormKeyOptions().filter((o) => /ship/i.test(o.value) || /ship/i.test(o.label))).toEqual([]);
  });

  it("a shipment's whole life writes only to the three shipping tables (and the SHIP counter)", async () => {
    seed("shippingCarrier", [{ id: "car-1", name: "Old Dominion", sortOrder: 1, retiredAt: null }]);
    const { id } = await shipped({ carrierId: "car-1" });
    as("carlos");
    await correct(id, { notes: "A note", reason: "adding a note" });
    await voidIt(id);
    const d = await draft("ivan");
    await save(d, { customerName: "x" });
    await call(DISCARD(req("DELETE"), ctx(d)));
    expect(Array.from(new Set(db.writes.map((w) => w.model))).sort()).toEqual(["shippingEvent", "shippingRecord"]);
    expect(Object.keys(db.tables).filter((t) => db.tables[t].length > 0).sort()).toEqual(["shippingCarrier", "shippingEvent", "shippingRecord", "user"]);
    expect(Object.keys(db.counters)).toEqual(["SHIP-2026"]);
  });
});

/**
 * Shipping Form — everything that reads or writes the database. The routes are thin wrappers around these
 * functions. Who may do what is decided only by `shippingCan` (src/lib/shipping.ts), here, on the server.
 *
 * A shipment starts as a draft without a number. Anyone may fill in any draft; the save is refused when
 * someone else saved in the meantime. At submit it gets its SHIP-YYYY-NNN reference and is locked: after
 * that only an admin changes it, with a reason, and every change is in its change log. Nothing submitted
 * is ever deleted; a draft that is discarded is.
 */
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import type { Prisma } from "@/generated/prisma";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getPacificToday } from "@/lib/pacific-time";
import { formatReference, isDate } from "@/lib/quality";
import { QUALITY_NEXT_NUMBER_SQL } from "@/lib/quality-sql";
import {
  DERIVED_FIELDS, FROZEN_MAX_F, LIST_DEFAULT_DAYS, LIST_PAGE_SIZE, OTHER_CARRIER, REFRIGERATED_MAX_F, SHIP_FIELDS, SHIP_REFERENCE_KIND, SHIP_STATUSES, TEMPERATURE_UNIT, customerSuggestions, defaultFrom,
  derive, diffFields, matchKey, matchesShipFilters, parseShipFields, shippingCan, submitProblems,
  type Change, type DuplicateRow, type FieldValue, type ShipEventAction, type ShipFilters, type ShipProblem, type ShipmentRow, type Viewer,
} from "@/lib/shipping";

export type Tx = Prisma.TransactionClient;
export interface Actor extends Viewer { id: string; name: string; role: string }
type Rec = NonNullable<Awaited<ReturnType<Tx["shippingRecord"]["findUnique"]>>>;

/** An expected refusal: the route turns it into a JSON answer with this status. */
export class ShippingError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}
const refuse = (status: number, message: string, extra: Record<string, unknown> = {}) => new ShippingError(status, message, extra);
const invalid = (problems: ShipProblem[]) => refuse(422, "Some fields need attention.", { problems });
const NOT_FOUND = "Shipment not found.";

/** The person signed in, as the database knows them now (role and name are not taken from the browser's session). Null when the account is gone or not active. */
export async function shippingActor(session: { user: { id: string } } | null): Promise<Actor | null> {
  if (!session) return null;
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, name: true, role: true, active: true } });
  return user && user.active ? { id: user.id, name: user.name?.trim() || "Unknown", role: String(user.role) } : null;
}

/**
 * The check every shipping route goes through: 401 without a session, 403 for an account that is no
 * longer active. `okStatus` may depend on the answer (201 for a new draft, 200 for one that was reopened).
 */
export async function shippingRoute<T>(fn: (actor: Actor) => Promise<T>, okStatus: number | ((out: T) => number) = 200): Promise<NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const actor = await shippingActor(session);
    if (!actor || !shippingCan.use(actor)) return NextResponse.json({ error: "Forbidden — your account is not active" }, { status: 403 });
    const out = await fn(actor);
    return NextResponse.json(out, { status: typeof okStatus === "function" ? okStatus(out) : okStatus });
  } catch (e) {
    if (e instanceof ShippingError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
    console.error("[shipping]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Could not save. Nothing was changed." }, { status: 500 });
  }
}

const write = <T,>(fn: (tx: Tx) => Promise<T>): Promise<T> => prisma.$transaction(fn);
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
/** A record as the pages get it: the day shipped as YYYY-MM-DD, moments as ISO strings. */
const serialize = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, isDate(v) ? (k === "dateShipped" ? day(v) : v.toISOString()) : v]));
const toDb = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, k === "dateShipped" && typeof v === "string" ? toDate(v) : v]));
const ALL_FIELDS = [...SHIP_FIELDS, ...DERIVED_FIELDS];

function recordEvent(tx: Tx, rec: { id: string; reference: string | null }, action: ShipEventAction, actor: Actor, changes: Change[] = [], note?: string | null) {
  return tx.shippingEvent.create({ data: { recordId: rec.id, reference: rec.reference ?? "", action, userId: actor.id, userName: actor.name, changes: changes as never, note: note?.trim() || null } });
}

async function load(tx: Tx, viewer: Viewer, id: string): Promise<Rec> {
  const row = await tx.shippingRecord.findUnique({ where: { id } });
  if (!row || !shippingCan.viewAll(viewer)) throw refuse(404, NOT_FOUND);
  return row;
}

const conflict = (current: Rec) => refuse(409, "Someone else changed this shipment. Your page now shows the latest version.", { code: "conflict", record: serialize(current) });
/** A save must say which version it started from; a stale one is refused (409) before anything else happens. */
function mustBeCurrent(current: Rec, expected: unknown) {
  if (typeof expected !== "string") throw refuse(400, "expectedUpdatedAt is required.");
  if (expected !== current.updatedAt.toISOString()) throw conflict(current);
}
/** Writes a change, refusing if someone else saved between the read and the write. */
async function save(tx: Tx, current: Rec, data: Record<string, unknown>, actor: Actor): Promise<Date> {
  const now = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
  const res = await tx.shippingRecord.updateMany({ where: { id: current.id, updatedAt: current.updatedAt }, data: { ...data, updatedAt: now, updatedById: actor.id } as never });
  if (res.count !== 1) throw conflict(current);
  return now;
}

/**
 * The values a request leaves the shipment with: what was sent, checked for shape, the carrier made
 * consistent with the list, and everything the server works out (the limit used, out of range, the count
 * of boxes not ticked, needs attention). Room Temperature takes no reading: it is cleared.
 */
async function nextValues(tx: Tx, current: Rec, body: Record<string, unknown> | null): Promise<Record<string, FieldValue | number>> {
  const { data, problems } = parseShipFields(body);
  if (typeof data.carrierId === "string") {
    if (data.carrierId === current.carrierId) data.carrierName = current.carrierName;
    else {
      const item = await tx.shippingCarrier.findUnique({ where: { id: data.carrierId } });
      if (!item || item.retiredAt) problems.push({ field: "carrierName", message: "Freight carrier: that carrier is not in the list any more. Choose another, or choose Other." });
      else data.carrierName = item.name;
    }
  } else if ("carrierName" in data && !("carrierId" in data)) data.carrierId = null;
  if (problems.length) throw invalid(problems);
  const merged = { ...serialize(current), ...data };
  const d = derive(merged);
  return { ...data, temperatureF: d.temperatureF, temperatureLimitF: d.temperatureLimitF, temperatureOutOfRange: d.temperatureOutOfRange, uncheckedCount: d.uncheckedCount, needsAttention: d.needsAttention };
}
const changedData = (changes: Change[], next: Record<string, FieldValue | number>) => toDb(Object.fromEntries(changes.map((c) => [c.field, next[c.field]])));

// ── Drafts ──────────────────────────────────────────────────────────────────────

const EMPTY = {
  reference: null, status: "draft", carrierId: null, carrierName: "", customerName: "", invoiceNumber: "", customerPo: "", notes: "",
  vehicleClean: false, vehicleOdorFree: false, vehicleInsectFree: false, vehicleContaminationFree: false, transportType: null, temperatureF: null, temperatureUnit: TEMPERATURE_UNIT, temperatureLimitF: null,
  temperatureOutOfRange: false, docInvoice: false, docCoa: false, docBol: false, docShippingVerification: false, docReleased: false, docQuantitiesMatch: false, poStatus: null,
  uncheckedCount: 10, explanation: "", needsAttention: true, submittedById: null, submittedByName: "", submittedAt: null, correctedAt: null, correctedById: null, voidedAt: null, voidedById: null, voidReason: null,
};

/**
 * "New shipment": a draft on the server straight away, dated today (Pacific) and with the person's name.
 * If this person already has a draft nobody has touched since it was started, that one is reopened
 * (freshened to today) instead of piling up another empty one.
 */
export function createDraft(actor: Actor) {
  return write(async (tx) => {
    if (!shippingCan.create(actor)) throw refuse(403, "Forbidden");
    const now = new Date();
    const fresh = { dateShipped: toDate(getPacificToday()), employeeName: actor.name, createdAt: now, updatedAt: now, updatedById: actor.id };
    const mine = await tx.shippingRecord.findMany({ where: { status: "draft", createdById: actor.id } });
    const untouched = mine.filter((r) => r.updatedAt.getTime() === r.createdAt.getTime()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (untouched) {
      await tx.shippingRecord.updateMany({ where: { id: untouched.id }, data: fresh });
      return { id: untouched.id, reopened: true };
    }
    const row = await tx.shippingRecord.create({ data: { ...EMPTY, ...fresh, createdById: actor.id, createdByName: actor.name } });
    await recordEvent(tx, row, "created", actor);
    return { id: row.id, reopened: false };
  });
}

const mustBeDraft = (current: Rec) => {
  if (current.status !== "draft") throw refuse(409, `This shipment is ${SHIP_STATUSES[current.status]?.toLowerCase() ?? current.status}. It is locked: only an admin can change it, with a reason.`, { code: "locked" });
};

/** Autosave of a draft. Any user may save any draft; a stale save is refused with the latest version. */
export function saveDraft(actor: Actor, id: string, body: Record<string, unknown> | null) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!shippingCan.editDraft(actor)) throw refuse(403, "Forbidden");
    mustBeDraft(current);
    mustBeCurrent(current, body?.expectedUpdatedAt);
    const next = await nextValues(tx, current, body);
    const changes = diffFields(current, next, ALL_FIELDS);
    if (changes.length === 0) return { updatedAt: current.updatedAt.toISOString(), changed: 0 };
    const now = await save(tx, current, changedData(changes, next), actor);
    // The values of a draft are not logged save by save; that someone else took it up is
    if (current.updatedById !== actor.id) await recordEvent(tx, current, "draft_edited", actor, [], `${actor.name} started editing this draft.`);
    return { updatedAt: now.toISOString(), changed: changes.length };
  });
}

/** Discards a draft: the row and its log lines are really deleted. Its creator or an admin; never a submitted shipment. */
export function discardDraft(actor: Actor, id: string) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (current.status !== "draft") throw refuse(409, "Only a draft can be discarded. A submitted shipment is kept; an admin can void it.", { code: "locked" });
    if (!shippingCan.discardDraft(actor, current)) throw refuse(403, "Only the person who started this draft, or an admin, can discard it.");
    await tx.shippingEvent.deleteMany({ where: { recordId: id } });
    await tx.shippingRecord.delete({ where: { id } });
    return { discarded: true };
  });
}

// ── Submit, correct, void ───────────────────────────────────────────────────────

/** Everything a submit or a correction must satisfy, on the values the shipment would end up with. */
function checked(current: Rec, next: Record<string, FieldValue | number>): Record<string, FieldValue | number> {
  const merged = { ...serialize(current), ...next };
  const problems = submitProblems(merged, getPacificToday());
  if (problems.length) throw invalid(problems);
  // The explanation belongs to an unticked box or a high reading; with neither, none is kept
  return derive(merged).explanationRequired ? next : { ...next, explanation: "" };
}

/**
 * Submit: the shipment gets the next SHIP number of the Pacific year, is stamped with the person signed
 * in and the time, and is locked. Its log line holds every value as submitted.
 */
export function submitShipment(actor: Actor, id: string, body: Record<string, unknown> | null) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!shippingCan.submit(actor)) throw refuse(403, "Forbidden");
    mustBeDraft(current);
    mustBeCurrent(current, body?.expectedUpdatedAt);
    const next = checked(current, await nextValues(tx, current, body));
    // The number is taken last, inside the same transaction: a refused submit never uses one
    const year = Number(getPacificToday().slice(0, 4));
    const numbers = await tx.$queryRawUnsafe<{ lastNumber: number | bigint }[]>(QUALITY_NEXT_NUMBER_SQL, SHIP_REFERENCE_KIND, year);
    const reference = formatReference(SHIP_REFERENCE_KIND, year, Number(numbers[0].lastNumber));
    const submittedAt = new Date();
    const now = await save(tx, current, { ...changedData(diffFields(current, next, ALL_FIELDS), next), reference, status: "submitted", submittedById: actor.id, submittedByName: actor.name, submittedAt }, actor);
    const stored = { ...serialize(current), ...next };
    await recordEvent(tx, { id, reference }, "submitted", actor, diffFields({}, { reference, status: "submitted", ...Object.fromEntries(ALL_FIELDS.filter((f) => f !== "carrierId").map((f) => [f, stored[f]])) }));
    return { id, reference, status: "submitted", updatedAt: now.toISOString() };
  });
}

const reasonOf = (body: { reason?: unknown } | null, what: string) => {
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 3) throw invalid([{ field: "reason", message: `Reason: say why you are ${what} this shipment.` }]);
  return reason;
};

/** An admin corrects a submitted shipment, with a reason. The same rules as a submit apply; the log shows each old and new value. */
export function correctShipment(actor: Actor, id: string, body: Record<string, unknown> | null) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!shippingCan.correct(actor)) throw refuse(403, "Only an admin can correct a submitted shipment.");
    if (current.status !== "submitted") throw refuse(409, current.status === "draft" ? "This shipment is still a draft: fill it in and submit it." : "A void shipment cannot be corrected.", { code: "not_submitted" });
    mustBeCurrent(current, body?.expectedUpdatedAt);
    const reason = reasonOf(body, "correcting");
    const next = checked(current, await nextValues(tx, current, body));
    const changes = diffFields(current, next, ALL_FIELDS);
    if (changes.length === 0) throw refuse(409, "Nothing was changed, so there is nothing to correct.", { code: "no_change" });
    const now = await save(tx, current, { ...changedData(changes, next), correctedAt: new Date(), correctedById: actor.id }, actor);
    await recordEvent(tx, current, "corrected", actor, changes.filter((c) => c.field !== "carrierId"), reason);
    return { status: "submitted", updatedAt: now.toISOString(), changed: changes.length };
  });
}

/** An admin voids a submitted shipment, with a reason. It is kept, read-only, and marked void. */
export function voidShipment(actor: Actor, id: string, body: { reason?: unknown; expectedUpdatedAt?: unknown } | null) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!shippingCan.void(actor)) throw refuse(403, "Only an admin can void a shipment.");
    if (current.status === "void") throw refuse(409, "This shipment is already void.");
    if (current.status !== "submitted") throw refuse(409, "A draft is discarded, not voided.", { code: "not_submitted" });
    mustBeCurrent(current, body?.expectedUpdatedAt);
    const reason = reasonOf(body, "voiding");
    const now = await save(tx, current, { status: "void", voidedAt: new Date(), voidedById: actor.id, voidReason: reason }, actor);
    await recordEvent(tx, current, "voided", actor, [{ field: "status", from: "submitted", to: "void" }, { field: "voidReason", from: null, to: reason }], reason);
    return { status: "void", updatedAt: now.toISOString() };
  });
}

// ── Reads ───────────────────────────────────────────────────────────────────────

/**
 * Other shipments with the same invoice number (capitals and spaces aside), drafts included, void ones
 * not. A warning, never a block. Worked out every time it is asked for; nothing about it is stored.
 */
export async function findDuplicates(viewer: Viewer, invoiceNumber: unknown, exceptId?: string | null): Promise<DuplicateRow[]> {
  const key = matchKey(invoiceNumber);
  if (!key || !shippingCan.viewAll(viewer)) return [];
  const rows = await prisma.shippingRecord.findMany({ where: { status: { in: ["draft", "submitted"] } }, select: { id: true, reference: true, status: true, dateShipped: true, customerName: true, invoiceNumber: true, createdAt: true } });
  return rows
    .filter((r) => r.id !== exceptId && matchKey(r.invoiceNumber) === key)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((r) => ({ id: r.id, reference: r.reference, status: r.status, dateShipped: day(r.dateShipped), customerName: r.customerName }));
}

export async function getShipment(viewer: Actor, id: string) {
  const row = await load(prisma, viewer, id);
  const events = await prisma.shippingEvent.findMany({ where: { recordId: id } });
  const draft = row.status === "draft";
  return {
    record: serialize(row),
    events: events.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((e) => ({ id: e.id, action: e.action, userName: e.userName, createdAt: e.createdAt.toISOString(), changes: e.changes as unknown as Change[], note: e.note })),
    duplicates: await findDuplicates(viewer, row.invoiceNumber, id),
    can: {
      edit: draft && shippingCan.editDraft(viewer), submit: draft && shippingCan.submit(viewer), discard: draft && shippingCan.discardDraft(viewer, row),
      correct: row.status === "submitted" && shippingCan.correct(viewer), void: row.status === "submitted" && shippingCan.void(viewer),
    },
    viewer: { id: viewer.id, name: viewer.name }, today: getPacificToday(),
  };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const toRow = (viewer: Viewer, r: Rec): ShipmentRow => ({
  id: r.id, reference: r.reference, status: r.status, dateShipped: day(r.dateShipped), carrierName: r.carrierName, customerName: r.customerName, invoiceNumber: r.invoiceNumber, customerPo: r.customerPo,
  employeeName: r.employeeName, transportType: r.transportType, temperatureF: r.temperatureF, temperatureOutOfRange: r.temperatureOutOfRange, uncheckedCount: r.uncheckedCount, poStatus: r.poStatus,
  needsAttention: r.needsAttention, createdById: r.createdById, createdByName: r.createdByName, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), submittedAt: iso(r.submittedAt),
  canDiscard: r.status === "draft" && shippingCan.discardDraft(viewer, r),
});

/**
 * The log. Everything is filtered here, on the server: submitted and void shipments by the date shipped
 * (the last 90 days unless a range is given), newest first, a page at a time; drafts, which are few and
 * may be old, are returned whole, oldest first, unless the status filter leaves them out.
 */
export async function listShipments(viewer: Actor, filters: ShipFilters) {
  const today = getPacificToday();
  const from = filters.from ?? defaultFrom(today);
  const to = filters.to ?? null;
  const wanted = filters.status ? [filters.status] : ["draft", "submitted", "void"];
  const kept = wanted.filter((s) => s !== "draft");
  const [filed, drafts] = await Promise.all([
    kept.length ? prisma.shippingRecord.findMany({ where: { status: { in: kept }, dateShipped: { gte: toDate(from), ...(to ? { lte: toDate(to) } : {}) } } }) : Promise.resolve([] as Rec[]),
    wanted.includes("draft") && shippingCan.viewAll(viewer) ? prisma.shippingRecord.findMany({ where: { status: "draft" } }) : Promise.resolve([] as Rec[]),
  ]);
  const matching = filed.map((r) => toRow(viewer, r)).filter((r) => matchesShipFilters(r, filters))
    .sort((a, b) => (b.dateShipped ?? "").localeCompare(a.dateShipped ?? "") || (b.submittedAt ?? "").localeCompare(a.submittedAt ?? "") || (b.reference ?? "").localeCompare(a.reference ?? ""));
  const pages = Math.max(1, Math.ceil(matching.length / LIST_PAGE_SIZE));
  const page = Math.min(Math.max(1, filters.page ?? 1), pages);
  return {
    records: matching.slice((page - 1) * LIST_PAGE_SIZE, page * LIST_PAGE_SIZE), total: matching.length, page, pages, pageSize: LIST_PAGE_SIZE,
    drafts: drafts.map((r) => toRow(viewer, r)).filter((r) => matchesShipFilters(r, filters)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    range: { from, to, defaultDays: LIST_DEFAULT_DAYS, isDefault: !filters.from && !filters.to },
    today, now: new Date().toISOString(), viewer: { id: viewer.id, name: viewer.name, canEditCarriers: shippingCan.editCarriers(viewer) },
  };
}

/** What the form needs: the carriers in use, the customer names to suggest, today's Pacific date and the limits. */
export async function shippingOptions(viewer: Actor) {
  const [carriers, submitted] = await Promise.all([
    prisma.shippingCarrier.findMany({ where: { retiredAt: null } }),
    // Suggestions come only from shipments that were submitted and not voided: a typo in a draft never spreads
    prisma.shippingRecord.findMany({ where: { status: "submitted" }, select: { customerName: true, submittedAt: true } }),
  ]);
  return {
    carriers: carriers.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map((c) => ({ id: c.id, name: c.name })),
    customers: customerSuggestions(submitted.map((r) => ({ customerName: r.customerName, at: iso(r.submittedAt) }))),
    today: getPacificToday(), limits: { refrigerated: REFRIGERATED_MAX_F, frozen: FROZEN_MAX_F, unit: TEMPERATURE_UNIT },
    viewer: { id: viewer.id, name: viewer.name, canEditCarriers: shippingCan.editCarriers(viewer), isAdmin: shippingCan.correct(viewer) },
  };
}

// ── The carrier list ────────────────────────────────────────────────────────────

const mustEditCarriers = (actor: Actor) => { if (!shippingCan.editCarriers(actor)) throw refuse(403, "Forbidden — supervisors and admins only"); };
const cleanName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const NAME_PROBLEM: ShipProblem = { field: "name", message: "Name: enter the name of the carrier (200 characters at most)." };
const badName = (name: string) => !name || name.length > 200 || name.toLowerCase() === OTHER_CARRIER;

/** The whole list, retired carriers included, for the editor. */
export async function listCarriers(actor: Actor) {
  mustEditCarriers(actor);
  const items = await prisma.shippingCarrier.findMany();
  return { items: items.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map((c) => ({ id: c.id, name: c.name, retiredAt: c.retiredAt?.toISOString() ?? null })) };
}

async function nameTaken(tx: Tx, name: string, exceptId?: string) {
  const inUse = await tx.shippingCarrier.findMany({ where: { retiredAt: null } });
  return inUse.some((c) => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase());
}

export function addCarrier(actor: Actor, body: { name?: unknown } | null) {
  return write(async (tx) => {
    mustEditCarriers(actor);
    const name = cleanName(body?.name);
    if (badName(name)) throw invalid([NAME_PROBLEM]);
    if (await nameTaken(tx, name)) throw refuse(409, `"${name}" is already in the list.`);
    const all = await tx.shippingCarrier.findMany();
    const now = new Date();
    const row = await tx.shippingCarrier.create({
      data: { name, sortOrder: all.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1, retiredAt: null, retiredById: null, createdById: actor.id, updatedById: actor.id, createdAt: now, updatedAt: now },
    });
    return { id: row.id };
  });
}

/** Rename, retire or bring back a carrier. Carriers are never deleted: past shipments keep the name they were shipped with. */
export function updateCarrier(actor: Actor, id: string, body: { name?: unknown; retired?: unknown } | null) {
  return write(async (tx) => {
    mustEditCarriers(actor);
    const item = await tx.shippingCarrier.findUnique({ where: { id } });
    if (!item) throw refuse(404, "That carrier was not found.");
    const data: Record<string, unknown> = {};
    if (body && "name" in body) {
      const name = cleanName(body.name);
      if (badName(name)) throw invalid([NAME_PROBLEM]);
      if (!item.retiredAt && (await nameTaken(tx, name, id))) throw refuse(409, `"${name}" is already in the list.`);
      if (name !== item.name) data.name = name;
    }
    if (body && typeof body.retired === "boolean" && body.retired !== !!item.retiredAt) {
      if (!body.retired && (await nameTaken(tx, (data.name as string) ?? item.name, id))) throw refuse(409, `"${item.name}" is already in the list.`);
      Object.assign(data, body.retired ? { retiredAt: new Date(), retiredById: actor.id } : { retiredAt: null, retiredById: null });
    }
    if (Object.keys(data).length === 0) return { changed: 0 };
    await tx.shippingCarrier.update({ where: { id }, data: { ...data, updatedById: actor.id, updatedAt: new Date() } });
    return { changed: Object.keys(data).length };
  });
}

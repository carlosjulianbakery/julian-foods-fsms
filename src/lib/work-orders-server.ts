/**
 * Maintenance Work Orders — everything that reads or writes the database. The routes are thin wrappers
 * around these functions. Every write is one transaction that also writes its line in the change log.
 * Who may do what is decided only by `workOrderCan` (src/lib/work-orders.ts), here, on the server.
 */
import { del } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import type { Prisma } from "@/generated/prisma";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { getPacificToday, toPacificDateStr } from "@/lib/pacific-time";
import { ATTACHMENT_MAX_BYTES, REFERENCE_KIND, formatDay, formatReference, isDate } from "@/lib/quality";
import { QUALITY_NEXT_NUMBER_SQL } from "@/lib/quality-sql";
import { completeRuleInstanceForSubmission } from "@/lib/task-completion";
import { RANK_STEP } from "@/lib/task-order";
import {
  OTHER_EQUIPMENT, STEP2_FIELDS, WORK_ORDER_FORM_KEY, WORK_ORDER_WINDOW_MODE, WO_ATTACHMENT_KINDS, WO_FACILITIES, WO_PRIORITIES, WO_RULE_TITLE, WO_STATUSES, completionProblems, defaultFacility, diffFields, dueDateFor,
  editNeedsReason, filterWorkOrders, isOpenStatus, isOverdue, parseRequest, parseRequestEdit, parseStep2, priorityDueDate, step2OrderProblems, taskHasRealHistory, taskStatusForDue, woAttachmentFolder,
  woAttachmentPathname, woAttachmentProblem, woNotificationKey, workOrderCan, workOrderTaskKey, workOrderTaskLabel,
  type Change, type FieldValue, type RequestEditState, type Viewer, type WoAttachmentInput, type WoEventAction, type WoProblem, type WorkOrderAttachmentRow, type WorkOrderFilters, type WorkOrderRow,
} from "@/lib/work-orders";
import { workOrderExportFileName, workOrdersCsv, type WorkOrderExportRow } from "@/lib/work-orders-export";
import { buildWorkOrderPdfHtml } from "@/lib/work-orders-pdf";

export type Tx = Prisma.TransactionClient;
export interface Actor extends Viewer { id: string; name: string; role: string }
type Wo = NonNullable<Awaited<ReturnType<Tx["workOrder"]["findUnique"]>>>;

/** An expected refusal: the route turns it into a JSON answer with this status. */
export class WorkOrderError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}
const refuse = (status: number, message: string, extra: Record<string, unknown> = {}) => new WorkOrderError(status, message, extra);
const invalid = (problems: WoProblem[]) => refuse(422, "Some fields need attention.", { problems });
const NOT_FOUND = "Work order not found.";

/** The person signed in, as the database knows them now (role and name are not taken from the browser's session). Null when the account is gone or not active. */
export async function currentActor(session: { user: { id: string } } | null): Promise<Actor | null> {
  if (!session) return null;
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, name: true, role: true, active: true } });
  return user && user.active ? { id: user.id, name: user.name?.trim() || "Unknown", role: String(user.role) } : null;
}

/** The check every work order route goes through: 401 without a session, 403 for an account that is no longer active. */
export async function workOrderRoute(fn: (actor: Actor) => Promise<unknown>, okStatus = 200): Promise<NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const actor = await currentActor(session);
    if (!actor) return NextResponse.json({ error: "Forbidden — your account is not active" }, { status: 403 });
    return NextResponse.json(await fn(actor), { status: okStatus });
  } catch (e) {
    if (e instanceof WorkOrderError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
    console.error("[work-orders]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Could not save. Nothing was changed." }, { status: 500 });
  }
}

/** For routes that do not answer JSON (a file, a CSV): the person signed in, or the 401 / 403 answer to return. */
export async function workOrderActor(): Promise<{ actor: Actor; response?: undefined } | { actor?: undefined; response: NextResponse }> {
  const session = await getServerSession(authOptions);
  if (!session) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const actor = await currentActor(session);
  return actor ? { actor } : { response: NextResponse.json({ error: "Forbidden — your account is not active" }, { status: 403 }) };
}
/** Turns an expected refusal into its JSON answer, for the routes that do not go through workOrderRoute. */
export function refusalResponse(e: unknown, fallback: string): NextResponse {
  if (e instanceof WorkOrderError) return NextResponse.json({ error: e.message, ...e.extra }, { status: e.status });
  console.error("[work-orders]", e instanceof Error ? e.message : e);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

const write = <T,>(fn: (tx: Tx) => Promise<T>): Promise<T> => prisma.$transaction(fn);
const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const DAY_FIELDS = ["dueDate", "startDate", "completedDate"];
/** A record as the pages get it: days as YYYY-MM-DD, moments as ISO strings. */
const serialize = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, isDate(v) ? (DAY_FIELDS.includes(k) ? day(v) : v.toISOString()) : v]));

function recordEvent(tx: Tx, wo: { id: string; reference: string }, action: WoEventAction, actor: Actor, changes: Change[] = [], note?: string | null) {
  return tx.workOrderEvent.create({ data: { workOrderId: wo.id, reference: wo.reference, action, userId: actor.id, userName: actor.name, changes: changes as never, note: note?.trim() || null } });
}

// ── Notifications (in the app's bell). Nobody is ever notified of their own action. ──

const brief = (text: string, max = 80) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
interface NotifyAbout { id: string; reference: string; equipmentName: string; problem: string; dueDate: Date; taskInstanceId: string | null }

/** Tells the assignee a work order is now theirs. `eventId` is the change-log entry of the assignment: one notification per entry, however often it is retried. */
async function notifyAssigned(actor: Actor, wo: NotifyAbout, assigneeId: string | null, eventId: string, reassigned: boolean) {
  if (!assigneeId || assigneeId === actor.id) return;
  await notifyUser({
    userId: assigneeId, type: "WORK_ORDER_ASSIGNED", instanceId: wo.taskInstanceId ?? undefined,
    title: `${wo.reference} ${reassigned ? "reassigned" : "assigned"} to you`,
    body: `${brief(wo.equipmentName, 50)} — ${brief(wo.problem)} Due ${formatDay(day(wo.dueDate))}. ${reassigned ? "Reassigned" : "Requested"} by ${actor.name}.`,
    dedupeKey: woNotificationKey("WORK_ORDER_ASSIGNED", wo.id, eventId),
  });
}
/** Tells the requester their work order was completed. */
async function notifyCompleted(actor: Actor, wo: NotifyAbout, requesterId: string | null, eventId: string) {
  if (!requesterId || requesterId === actor.id) return;
  await notifyUser({
    userId: requesterId, type: "WORK_ORDER_COMPLETED", instanceId: wo.taskInstanceId ?? undefined,
    title: `${wo.reference} completed`,
    body: `${brief(wo.equipmentName, 50)} — completed by ${actor.name}.`,
    dedupeKey: woNotificationKey("WORK_ORDER_COMPLETED", wo.id, eventId),
  });
}

/**
 * Tells the assignee that a work order assigned to them was cancelled or voided by someone else. It is
 * written after the cancellation has committed, and it is not tied to the task: cancelling removes an
 * untouched task together with that task's notifications, and this one must outlive that cleanup.
 */
async function notifyCancelled(actor: Actor, wo: NotifyAbout, assigneeId: string | null, eventId: string, reason: string) {
  if (!assigneeId || assigneeId === actor.id) return;
  await notifyUser({
    userId: assigneeId, type: "WORK_ORDER_CANCELLED",
    title: `${wo.reference} cancelled`,
    body: `${brief(wo.equipmentName, 50)} — cancelled by ${actor.name}. Reason: ${brief(reason, 120)}`,
    dedupeKey: woNotificationKey("WORK_ORDER_CANCELLED", wo.id, eventId),
  });
}

/** The work order, or 404. Someone who may not see it also gets 404: its existence is not given away. */
async function load(tx: Tx, viewer: Viewer, id: string): Promise<Wo> {
  const row = await tx.workOrder.findUnique({ where: { id } });
  if (!row || !workOrderCan.view(viewer, row)) throw refuse(404, NOT_FOUND);
  return row;
}

/** Saves a change, refusing if someone else saved in the meantime (409). */
async function save(tx: Tx, current: Wo, data: Record<string, unknown>, expected: unknown, actor: Actor): Promise<Date> {
  const conflict = () => refuse(409, "Someone else changed this work order. Reload to see the latest version.", { code: "conflict" });
  if (typeof expected !== "string") throw refuse(400, "expectedUpdatedAt is required.");
  if (expected !== current.updatedAt.toISOString()) throw conflict();
  const now = new Date(Math.max(Date.now(), current.updatedAt.getTime() + 1));
  const res = await tx.workOrder.updateMany({ where: { id: current.id, updatedAt: current.updatedAt }, data: { ...data, updatedAt: now, updatedById: actor.id } as never });
  if (res.count !== 1) throw conflict();
  return now;
}

async function activeUser(tx: Tx, id: string | null | undefined): Promise<{ id: string; name: string } | null> {
  if (!id) return null;
  const u = await tx.user.findUnique({ where: { id }, select: { id: true, name: true, active: true } });
  return u && u.active ? { id: u.id, name: u.name } : null;
}

// ── The task: one per work order, always owned by the assignee ──────────────────

const ruleTitle = (facility: string) => (facility === "Julian Bakery" ? WO_RULE_TITLE : `${WO_RULE_TITLE} — ${facility}`);

/**
 * The system rule the tasks of a facility hang from, created on first use. ONE_OFF with a date in the
 * past, so the task generator never produces anything for it; its tasks are created, moved and removed
 * here and nowhere else. Ranked after every existing rule.
 */
export async function ensureWorkOrderRule(tx: Tx, facilityName: string, actor: Actor): Promise<{ id: string; created: boolean }> {
  const facility = await tx.facility.findUnique({ where: { name: facilityName }, select: { id: true } });
  if (!facility) throw refuse(500, `The facility "${facilityName}" was not found, so its work order rule cannot be created.`);
  const existing = await tx.taskRule.findFirst({ where: { formKey: WORK_ORDER_FORM_KEY, facilityId: facility.id }, select: { id: true } });
  if (existing) return { id: existing.id, created: false };
  // The rule needs an owner; every task names its own person, so this is only what the Task Rules page shows
  const admins = await tx.user.findMany({ where: { role: "ADMIN", active: true }, select: { id: true, createdAt: true } });
  const ownerId = actor.role === "ADMIN" ? actor.id : admins.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0]?.id ?? actor.id;
  const lastRank = (await tx.taskRule.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0;
  const rule = await tx.taskRule.create({
    data: {
      title: ruleTitle(facilityName), description: "Managed by the system: one task per maintenance work order, for the person it is assigned to. Change the work order to change its task.",
      facilityId: facility.id, ownerId, triggerType: "ONE_OFF", recurrenceUnit: null, recurrenceEvery: 1, recurrenceStart: new Date("2026-01-01T00:00:00Z"),
      formKey: WORK_ORDER_FORM_KEY, windowMode: WORK_ORDER_WINDOW_MODE, isActive: true, sortOrder: lastRank + RANK_STEP,
    },
    select: { id: true },
  });
  return { id: rule.id, created: true };
}

/** Creates the task of a work order for its assignee. A task without a person is never written. */
async function createTask(tx: Tx, actor: Actor, wo: { id: string; reference: string; facility: string; equipmentName: string; problem: string; dueDate: Date; assigneeId: string | null; assigneeName: string }): Promise<string> {
  if (!wo.assigneeId) throw refuse(500, "A work order task needs an assignee.");
  const rule = await ensureWorkOrderRule(tx, wo.facility, actor);
  const due = day(wo.dueDate)!;
  const task = await tx.ruleInstance.create({
    data: {
      ruleId: rule.id, dueDate: wo.dueDate, status: taskStatusForDue(due, getPacificToday()), label: workOrderTaskLabel(wo.reference, wo.equipmentName, wo.problem),
      calendarKey: workOrderTaskKey(wo.id), source: "MANUAL", ownerUserId: wo.assigneeId,
    },
  });
  await tx.taskInstanceAudit.create({ data: { instanceId: task.id, action: "created", userId: actor.id, note: `Created for ${wo.reference} (assigned to ${wo.assigneeName})` } });
  await tx.workOrder.updateMany({ where: { id: wo.id }, data: { taskInstanceId: task.id } });
  return task.id;
}

const taskOf = (tx: Tx, wo: { taskInstanceId: string | null }) => (wo.taskInstanceId ? tx.ruleInstance.findUnique({ where: { id: wo.taskInstanceId } }) : Promise.resolve(null));
const TASK_OPEN = ["UPCOMING", "DUE_TODAY", "OVERDUE", "IN_PROGRESS"];

/** Marks the task done through the app's shared completion helper (its audit row; late if past the due date). Never fails the work order. */
async function completeTask(actor: Actor, wo: { id: string; facility: string }, taskId: string | null): Promise<string | null> {
  if (!taskId) return null;
  try {
    return await completeRuleInstanceForSubmission({
      formKey: WORK_ORDER_FORM_KEY, facilityName: wo.facility, submissionId: wo.id, userId: actor.id, submissionDate: getPacificToday(), taskId, prismaClient: prisma as never,
    });
  } catch (e) {
    console.error("[work-orders] task completion failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * Self-heal, run when the list or a record is loaded: a work order that is already Completed but whose
 * task was left open gets that task completed. Only tasks of the work order rule that a work order points
 * at are looked at. Running it again changes nothing. Never fails the load.
 */
export async function healWorkOrderTasks(actor: Actor, id?: string): Promise<string[]> {
  const healed: string[] = [];
  try {
    const done = await prisma.workOrder.findMany({ where: { status: "completed", taskInstanceId: { not: null }, ...(id ? { id } : {}) } });
    if (done.length === 0) return healed;
    const tasks = await prisma.ruleInstance.findMany({ where: { id: { in: done.map((w) => w.taskInstanceId!) }, status: { in: TASK_OPEN as never } }, include: { rule: { select: { formKey: true } } } });
    for (const wo of done) {
      const task = tasks.find((t) => t.id === wo.taskInstanceId);
      if (!task || task.rule.formKey !== WORK_ORDER_FORM_KEY) continue;
      if ((await completeTask(actor, wo, task.id)) !== task.id) continue;
      await write((tx) => recordEvent(tx, wo, "task_completed", actor, [{ field: "task", from: "Open", to: "Done" }], "The task was still open although this work order was already completed. It was completed automatically when the work order was opened."));
      healed.push(wo.id);
    }
  } catch (e) {
    console.error("[work-orders] task self-heal failed:", e instanceof Error ? e.message : e);
  }
  return healed;
}

// ── Step 1: the request ─────────────────────────────────────────────────────────

/** Open work orders for the same equipment at the same facility: shown as a warning, never a block. */
export async function findDuplicates(viewer: Viewer, facility: string, equipmentId: string | null, equipmentName: string, exceptId?: string) {
  const name = equipmentName.trim().toLowerCase();
  if (!facility || (!equipmentId && !name)) return [];
  const open = await prisma.workOrder.findMany({ where: { facility, status: { in: ["open", "in_progress"] } } });
  return open
    .filter((w) => w.id !== exceptId && ((!!equipmentId && w.equipmentId === equipmentId) || (!!name && w.equipmentName.trim().toLowerCase() === name)))
    .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())
    // Someone who may not open the other work order still learns that one exists, but not what it says
    .map((w) => ({ id: workOrderCan.view(viewer, w) ? w.id : null, reference: w.reference, status: w.status, priority: w.priority, requestedAt: w.requestedAt.toISOString(), requestedByName: w.requestedByName, assigneeName: w.assigneeName }));
}

export async function createWorkOrder(actor: Actor, body: Record<string, unknown> | null) {
  const made = await write(async (tx) => {
    if (!workOrderCan.create(actor)) throw refuse(403, "Forbidden");
    const { data, problems } = parseRequest(body);
    // The equipment comes from the facility's list, or is typed by hand ("Other")
    if (data.equipmentId) {
      const item = await tx.workOrderEquipment.findUnique({ where: { id: data.equipmentId } });
      if (!item || item.facility !== data.facility || item.retiredAt) problems.push({ field: "equipmentName", message: "Equipment or area: that item is not in this facility's list any more. Choose another, or choose Other." });
      else data.equipmentName = item.name;
    }
    const assignee = await activeUser(tx, data.assigneeId);
    if (data.assigneeId && !assignee) problems.push({ field: "assigneeId", message: "Assigned to: choose an active user." });
    if (problems.length) throw invalid(problems);

    const now = new Date();
    const today = getPacificToday();
    const year = Number(today.slice(0, 4));
    const numbers = await tx.$queryRawUnsafe<{ lastNumber: number | bigint }[]>(QUALITY_NEXT_NUMBER_SQL, REFERENCE_KIND.workOrder, year);
    const reference = formatReference(REFERENCE_KIND.workOrder, year, Number(numbers[0].lastNumber));
    const dueDate = toDate(dueDateFor(data.priority, today));
    const row = await tx.workOrder.create({
      data: {
        reference, facility: data.facility, requestType: data.requestType, equipmentId: data.equipmentId, equipmentName: data.equipmentName, problem: data.problem, priority: data.priority,
        status: "open", dueDate, requestedById: actor.id, requestedByName: actor.name, requestedAt: now, assigneeId: assignee!.id, assigneeName: assignee!.name,
        startedAt: null, startDate: null, startTime: null, stopTime: null, repairedByKind: null, repairedByUserId: null, repairedByName: "", toolsAccounted: null, workDescription: "",
        completedDate: null, signatureName: "", signedById: null, signedAt: null, cancelledAt: null, cancelledById: null, cancelReason: null, taskInstanceId: null, updatedById: actor.id,
        createdAt: now, updatedAt: now, requestUpdatedAt: now,
      },
    });
    const event = await recordEvent(tx, row, "created", actor, diffFields({}, { facility: data.facility, requestType: data.requestType, equipmentName: data.equipmentName, priority: data.priority, dueDate: day(dueDate), assignee: assignee!.name, status: "open" }));
    const taskInstanceId = await createTask(tx, actor, row);
    return { row: { ...row, taskInstanceId }, eventId: event.id };
  });
  await notifyAssigned(actor, made.row, made.row.assigneeId, made.eventId, false);
  return { id: made.row.id, reference: made.row.reference, dueDate: day(made.row.dueDate) };
}

// ── Reads ───────────────────────────────────────────────────────────────────────

const toRow = (w: Wo): WorkOrderRow => ({
  id: w.id, reference: w.reference, facility: w.facility, requestType: w.requestType, equipmentName: w.equipmentName, problem: w.problem, priority: w.priority, status: w.status,
  dueDate: day(w.dueDate)!, requestedById: w.requestedById, requestedByName: w.requestedByName, requestedAt: w.requestedAt.toISOString(), assigneeId: w.assigneeId,
  assigneeName: w.assigneeName, completedDate: day(w.completedDate), updatedAt: w.updatedAt.toISOString(),
});

/** The list. Supervisors and admins get every work order; anyone else only those they requested or are assigned. The filter is applied here, in the query. */
export async function listWorkOrders(viewer: Actor) {
  const rows = await prisma.workOrder.findMany(workOrderCan.viewAll(viewer) ? undefined : { where: { OR: [{ requestedById: viewer.id }, { assigneeId: viewer.id }] } });
  return {
    workOrders: rows.filter((w) => workOrderCan.view(viewer, w)).sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime() || b.reference.localeCompare(a.reference)).map(toRow),
    today: getPacificToday(), viewer: { id: viewer.id, name: viewer.name, seesAll: workOrderCan.viewAll(viewer), canEditEquipment: workOrderCan.editEquipment(viewer) },
  };
}

export async function getWorkOrder(viewer: Actor, id: string) {
  const row = await load(prisma, viewer, id);
  const events = await prisma.workOrderEvent.findMany({ where: { workOrderId: id } });
  const task = await taskOf(prisma, row);
  const people = await prisma.user.findMany({ where: { id: { in: [row.assigneeId, row.repairedByUserId].filter((x): x is string => !!x) } }, select: { id: true, name: true, active: true } });
  const assignee = people.find((u) => u.id === row.assigneeId);
  return {
    record: serialize(row),
    events: events.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((e) => ({ id: e.id, action: e.action, userName: e.userName, createdAt: e.createdAt.toISOString(), changes: e.changes as unknown as Change[], note: e.note })),
    names: Object.fromEntries(people.map((u) => [u.id, u.name])),
    task: task ? { id: task.id, status: task.status as string, dueDate: day(task.dueDate)!, completedLate: task.completedLate, daysLate: task.daysLate } : null,
    // An assignee who was deactivated (or removed) can no longer do the work: the page says so until it is reassigned
    assigneeActive: !!assignee?.active,
    attachments: await listAttachments(prisma, viewer, row),
    can: {
      work: workOrderCan.work(viewer, row), reassign: workOrderCan.reassign(viewer, row), cancel: workOrderCan.cancel(viewer, row),
      addProblemFile: workOrderCan.addAttachment(viewer, row, "problem"), addRepairFile: workOrderCan.addAttachment(viewer, row, "repair"),
    },
    // Editing the request: decided here; its own version, so it never collides with a Step 2 save
    requestEdit: requestEditState(viewer, row),
    viewer: { id: viewer.id, name: viewer.name }, today: getPacificToday(),
  };
}

/** For "Start" on a task: the work order that holds this task. Null if none does, or if this person may not see it. */
export async function workOrderOfTask(viewer: Viewer, taskId: string | null | undefined): Promise<{ id: string; reference: string } | null> {
  if (!taskId) return null;
  const rows = await prisma.workOrder.findMany({ where: { taskInstanceId: taskId } });
  const row = rows.find((w) => workOrderCan.view(viewer, w));
  return row ? { id: row.id, reference: row.reference } : null;
}

/** What the forms need: the active users, each facility's equipment list, today's Pacific date and the facility to start on. */
export async function workOrderOptions(viewer: Actor) {
  const [users, equipment, mine, rules] = await Promise.all([
    prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } }),
    prisma.workOrderEquipment.findMany({ where: { retiredAt: null } }),
    prisma.workOrder.findMany({ where: { requestedById: viewer.id } }),
    prisma.taskRule.findMany({ where: { ownerId: viewer.id, isArchived: false }, include: { facility: { select: { name: true } } } }),
  ]);
  const last = mine.sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime())[0];
  return {
    users: users.sort((a, b) => a.name.localeCompare(b.name)),
    equipment: equipment.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map((e) => ({ id: e.id, facility: e.facility, name: e.name })),
    facilities: [...WO_FACILITIES], today: getPacificToday(), now: new Date().toISOString(),
    defaultFacility: defaultFacility(last?.facility, rules.map((r) => r.facility?.name ?? "")),
    viewer: { id: viewer.id, name: viewer.name, canEditEquipment: workOrderCan.editEquipment(viewer) },
  };
}

// ── Start, Step 2, reassign, cancel ─────────────────────────────────────────────

/** The assignee presses Start: Open → In progress, and the task goes to In progress with a "started" audit row. */
export function startWorkOrder(actor: Actor, id: string, expected?: unknown) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!workOrderCan.work(actor, current)) throw refuse(403, "Only the person this work order is assigned to (or an admin) can start it.");
    if (current.status !== "open") throw refuse(409, current.status === "in_progress" ? "This work order is already in progress." : `This work order is ${WO_STATUSES[current.status].toLowerCase()} and cannot be started.`, { code: "not_open" });
    const now = await save(tx, current, { status: "in_progress", startedAt: new Date() }, expected ?? current.updatedAt.toISOString(), actor);
    await recordEvent(tx, current, "started", actor, [{ field: "status", from: "open", to: "in_progress" }]);
    const task = await taskOf(tx, current);
    if (task && ["UPCOMING", "DUE_TODAY", "OVERDUE"].includes(task.status)) {
      await tx.ruleInstance.update({ where: { id: task.id }, data: { status: "IN_PROGRESS" } });
      await tx.taskInstanceAudit.create({ data: { instanceId: task.id, action: "started", userId: actor.id, note: `${current.reference} started` } });
    }
    return { status: "in_progress", updatedAt: now.toISOString() };
  });
}

/** The Step 2 values of a request, checked for shape and made consistent (the person's name is stored with their id). */
async function step2Data(tx: Tx, current: Wo, body: Record<string, unknown> | null): Promise<Record<string, FieldValue>> {
  const { data, problems } = parseStep2(body);
  const merged: Record<string, unknown> = { ...serialize(current), ...data };
  if (merged.repairedByKind === "external") data.repairedByUserId = null;
  if (typeof data.repairedByUserId === "string" && data.repairedByUserId !== current.repairedByUserId) {
    const person = await activeUser(tx, data.repairedByUserId);
    if (!person) problems.push({ field: "repairedByUserId", message: "Repaired by: choose an active user, or type the name." });
    else data.repairedByName = person.name;
  }
  problems.push(...step2OrderProblems({ ...merged, ...data }));
  if (problems.length) throw invalid(problems);
  return data as Record<string, FieldValue>;
}
const step2ToDb = (data: Record<string, FieldValue>) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, DAY_FIELDS.includes(k) && typeof v === "string" ? toDate(v) : v]));

function mustBeInProgress(current: Wo) {
  if (current.status === "open") throw refuse(409, "Press Start first: Step 2 is filled in once the work order is in progress.", { code: "not_started" });
  if (current.status !== "in_progress") throw refuse(409, `This work order is ${WO_STATUSES[current.status].toLowerCase()} and read-only.`, { code: "read_only" });
}

/** Save draft: stores what has been filled in of Step 2. The work order stays In progress. */
export function saveStep2Draft(actor: Actor, id: string, body: Record<string, unknown> | null) {
  return write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!workOrderCan.work(actor, current)) throw refuse(403, "Only the person this work order is assigned to (or an admin) can fill in Step 2.");
    mustBeInProgress(current);
    const data = await step2Data(tx, current, body);
    const changes = diffFields(current, data, [...STEP2_FIELDS]);
    if (typeof body?.expectedUpdatedAt !== "string") throw refuse(400, "expectedUpdatedAt is required.");
    if (changes.length === 0) { if (body.expectedUpdatedAt !== current.updatedAt.toISOString()) await save(tx, current, {}, body.expectedUpdatedAt, actor); return { updatedAt: current.updatedAt.toISOString(), changed: 0 }; }
    const now = await save(tx, current, step2ToDb(Object.fromEntries(changes.map((c) => [c.field, data[c.field]]))), body.expectedUpdatedAt, actor);
    await recordEvent(tx, current, "draft_saved", actor, changes);
    return { updatedAt: now.toISOString(), changed: changes.length };
  });
}

/**
 * Submit Step 2: everything must be filled in and the tools question answered Yes. The work order becomes
 * Completed, signed by the person logged in, and its task is completed right after the save commits.
 */
export async function completeWorkOrder(actor: Actor, id: string, body: Record<string, unknown> | null) {
  const out = await write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!workOrderCan.work(actor, current)) throw refuse(403, "Only the person this work order is assigned to (or an admin) can complete it.");
    mustBeInProgress(current);
    const data = await step2Data(tx, current, body);
    const problems = completionProblems({ ...serialize(current), ...data });
    if (problems.length) throw invalid(problems);
    const changes: Change[] = [{ field: "status", from: "in_progress", to: "completed" }, ...diffFields(current, data, [...STEP2_FIELDS])];
    const now = await save(tx, current, { ...step2ToDb(data), status: "completed", signedById: actor.id, signedAt: new Date() }, body?.expectedUpdatedAt, actor);
    const event = await recordEvent(tx, current, "completed", actor, changes);
    return { status: "completed", updatedAt: now.toISOString(), taskId: current.taskInstanceId, facility: current.facility, current, eventId: event.id };
  });
  const completedInstanceId = await completeTask(actor, { id, facility: out.facility }, out.taskId);
  await notifyCompleted(actor, out.current, out.current.requestedById, out.eventId);
  return { status: out.status, updatedAt: out.updatedAt, completedInstanceId };
}

/** Gives the work order to someone else. An order in progress goes back to Open; the task moves to the new person and keeps its history. */
export async function reassignWorkOrder(actor: Actor, id: string, body: { assigneeId?: unknown; expectedUpdatedAt?: unknown } | null) {
  const out = await write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!workOrderCan.reassign(actor, current)) throw refuse(403, "Only the requester, the person it is assigned to, or an admin can reassign this work order.");
    if (!isOpenStatus(current.status)) throw refuse(409, `This work order is ${WO_STATUSES[current.status].toLowerCase()} and cannot be reassigned.`, { code: "read_only" });
    const next = await activeUser(tx, typeof body?.assigneeId === "string" ? body.assigneeId : null);
    if (!next) throw invalid([{ field: "assigneeId", message: "Assigned to: choose an active user." }]);
    if (next.id === current.assigneeId) throw refuse(409, `This work order is already assigned to ${next.name}.`);
    const backToOpen = current.status === "in_progress";
    const changes: Change[] = [{ field: "assignee", from: current.assigneeName || null, to: next.name }, ...(backToOpen ? [{ field: "status", from: "in_progress", to: "open" } as Change] : [])];
    const now = await save(tx, current, { assigneeId: next.id, assigneeName: next.name, ...(backToOpen ? { status: "open", startedAt: null } : {}) }, body?.expectedUpdatedAt, actor);
    const event = await recordEvent(tx, current, "reassigned", actor, changes);
    let taskInstanceId = current.taskInstanceId;
    const task = await taskOf(tx, current);
    if (task && TASK_OPEN.includes(task.status)) {
      await tx.ruleInstance.update({
        where: { id: task.id },
        // The same task, now the new person's. Nobody is working on it yet, so its status follows its due date again.
        data: { ownerUserId: next.id, ...(task.status === "IN_PROGRESS" ? { status: taskStatusForDue(day(task.dueDate)!, getPacificToday()) as never } : {}) },
      });
      await tx.taskInstanceAudit.create({ data: { instanceId: task.id, action: "updated", userId: actor.id, note: `${current.reference} reassigned from ${current.assigneeName || "nobody"} to ${next.name}` } });
    } else if (!task) {
      taskInstanceId = await createTask(tx, actor, { ...current, assigneeId: next.id, assigneeName: next.name });
    }
    return { status: backToOpen ? "open" : current.status, assigneeId: next.id, updatedAt: now.toISOString(), about: { ...current, taskInstanceId }, eventId: event.id };
  });
  await notifyAssigned(actor, out.about, out.assigneeId, out.eventId, true);
  return { status: out.status, assigneeId: out.assigneeId, updatedAt: out.updatedAt };
}

/** Cancel / void, with a required reason. The work order is kept, read-only. */
export async function cancelWorkOrder(actor: Actor, id: string, body: { reason?: unknown; expectedUpdatedAt?: unknown } | null) {
  const out = await write(async (tx) => {
    const current = await load(tx, actor, id);
    if (!workOrderCan.cancel(actor, current)) throw refuse(403, "Only the requester or an admin can cancel this work order.");
    if (current.status === "cancelled") throw refuse(409, "This work order is already cancelled.");
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3) throw invalid([{ field: "reason", message: "Reason: say why you are cancelling this work order." }]);
    const now = await save(tx, current, { status: "cancelled", cancelledAt: new Date(), cancelledById: actor.id, cancelReason: reason }, body?.expectedUpdatedAt, actor);
    const event = await recordEvent(tx, current, "cancelled", actor, [{ field: "status", from: current.status, to: "cancelled" }, { field: "cancelReason", from: null, to: reason }], reason);
    const task = await taskOf(tx, current);
    if (task && TASK_OPEN.includes(task.status)) {
      const actions = (await tx.taskInstanceAudit.findMany({ where: { instanceId: task.id }, select: { action: true } })).map((a) => a.action);
      if (taskHasRealHistory(actions)) {
        // Someone acted on this task: it is kept, as skipped, with the reason
        const note = `Work order cancelled: ${reason}`;
        await tx.ruleInstance.update({ where: { id: task.id }, data: { status: "SKIPPED", skippedAt: new Date(), skippedById: actor.id, skipReason: note } });
        await tx.taskInstanceAudit.create({ data: { instanceId: task.id, action: "skipped", userId: actor.id, note } });
      } else {
        // Nobody acted on it: removed. Its creation row goes with it; the notifications about that task (the reminder, the
        // "assigned to you") go too. The "cancelled" notification is written after this, and is not tied to the task.
        await tx.notification.deleteMany({ where: { instanceId: task.id } });
        await tx.ruleInstance.delete({ where: { id: task.id } });
        await tx.workOrder.updateMany({ where: { id }, data: { taskInstanceId: null } });
      }
    }
    return { status: "cancelled", updatedAt: now.toISOString(), current, eventId: event.id, reason };
  });
  await notifyCancelled(actor, out.current, out.current.assigneeId, out.eventId, out.reason);
  return { status: out.status, updatedAt: out.updatedAt };
}

// ── Editing the request after it was opened ─────────────────────────────────────
// The request (problem, equipment, request type, priority) has its OWN version, `requestUpdatedAt`,
// separate from `updatedAt`, which Step 2 and the status actions use. An edit of the request checks and
// moves only its own version, so it never makes the assignee's Step 2 save stale, and a Step 2 save never
// makes an edit of the request stale.

/** The version of the request. A work order written before the column existed counts from its creation. */
const requestVersion = (w: Wo) => ((w as { requestUpdatedAt?: Date | null }).requestUpdatedAt ?? w.createdAt).toISOString();
const requestEditState = (viewer: Viewer, w: Wo): RequestEditState => ({
  allowed: workOrderCan.editRequest(viewer, w), priority: workOrderCan.changePriority(viewer, w), locked: !isOpenStatus(w.status), version: requestVersion(w),
});

/** Tells the assignee that the priority, the due date or the equipment of their work order changed. Never the person who made the change. */
async function notifyUpdated(actor: Actor, wo: NotifyAbout, assigneeId: string | null, eventId: string, changes: Change[]) {
  if (!assigneeId || assigneeId === actor.id) return;
  const of = (field: string) => changes.find((c) => c.field === field);
  const parts = [
    of("priority") ? `Priority: ${WO_PRIORITIES[String(of("priority")!.from)] ?? of("priority")!.from} → ${WO_PRIORITIES[String(of("priority")!.to)] ?? of("priority")!.to}.` : "",
    of("dueDate") ? `Due date: ${formatDay(String(of("dueDate")!.from))} → ${formatDay(String(of("dueDate")!.to))}.` : "",
    of("equipmentName") ? `Equipment or area: ${brief(String(of("equipmentName")!.from), 50)} → ${brief(String(of("equipmentName")!.to), 50)}.` : "",
  ].filter(Boolean);
  if (parts.length === 0) return;
  await notifyUser({
    userId: assigneeId, type: "WORK_ORDER_UPDATED", instanceId: wo.taskInstanceId ?? undefined,
    title: `${wo.reference} updated`,
    body: `${parts.join(" ")} Changed by ${actor.name}.`,
    dedupeKey: woNotificationKey("WORK_ORDER_UPDATED", wo.id, eventId),
  });
}

/** Open work orders for the equipment an edit would give this one, itself left out: a warning, never a block. */
export async function requestEditDuplicates(viewer: Actor, id: string, equipmentId: string | null, equipmentName: string) {
  const current = await load(prisma, viewer, id);
  let name = equipmentName;
  if (equipmentId) name = (await prisma.workOrderEquipment.findUnique({ where: { id: equipmentId } }))?.name ?? equipmentName;
  return { duplicates: await findDuplicates(viewer, current.facility, equipmentId, name, id) };
}

/**
 * Edits the request of a work order: the problem, the equipment or area, the request type and — an admin
 * only, with a reason — the priority. The facility is never changed. On a Completed or Cancelled work
 * order this is an admin's correction and needs a reason. Every edit writes its line in the change log
 * with the old and the new value of each field.
 *
 * The task follows: its label is rewritten on the same row when the equipment or the problem changes, and
 * its due date moves with the work order's when the priority changes. A task that is already finished is
 * left exactly as it is.
 */
export async function editWorkOrderRequest(actor: Actor, id: string, body: Record<string, unknown> | null) {
  const out = await write(async (tx) => {
    const current = await load(tx, actor, id);
    const open = isOpenStatus(current.status);
    if (!workOrderCan.editRequest(actor, current)) {
      throw refuse(403, open
        ? "Only the person who requested this work order, or an admin, can edit the request."
        : `This work order is ${WO_STATUSES[current.status].toLowerCase()} and locked: only an admin can correct it, with a reason.`, { code: open ? "forbidden" : "locked" });
    }
    if (typeof body?.expectedRequestUpdatedAt !== "string") throw refuse(400, "expectedRequestUpdatedAt is required.");
    const stale = () => refuse(409, "Someone else edited this request. Reload to see the latest version.", { code: "request_conflict" });
    if (body.expectedRequestUpdatedAt !== requestVersion(current)) throw stale();

    const { data, problems } = parseRequestEdit(body);
    if ("facility" in body && body.facility !== current.facility) {
      problems.push({ field: "facility", message: "Facility: it cannot be changed. Cancel this work order and open a new one for the other facility." });
    }
    // The equipment comes from this facility's list, or is typed by hand. The item it already has may stay even if it was retired since.
    if (typeof data.equipmentId === "string") {
      if (data.equipmentId === current.equipmentId) { delete data.equipmentId; delete data.equipmentName; }
      else {
        const item = await tx.workOrderEquipment.findUnique({ where: { id: data.equipmentId } });
        if (!item || item.facility !== current.facility || item.retiredAt) problems.push({ field: "equipmentName", message: "Equipment or area: that item is not in this facility's list any more. Choose another, or choose Other." });
        else data.equipmentName = item.name;
      }
    }
    const changesPriority = data.priority !== undefined && data.priority !== current.priority;
    if (changesPriority && !workOrderCan.changePriority(actor, current)) {
      throw refuse(403, open ? "Only an admin can change the priority." : `The priority cannot be changed once a work order is ${WO_STATUSES[current.status].toLowerCase()}.`, { code: "priority" });
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (editNeedsReason(current, changesPriority) && reason.length < 3) {
      problems.push({ field: "reason", message: changesPriority ? "Reason: say why the priority is changing." : "Reason: say why you are correcting this work order." });
    }
    if (problems.length) throw invalid(problems);

    // What really changes, field by field
    const next: Record<string, unknown> = { ...data };
    const changes = diffFields(current, next, ["requestType", "equipmentName", "problem", "priority"]);
    const today = getPacificToday();
    if (changesPriority) {
      const due = priorityDueDate(data.priority!, toPacificDateStr(current.requestedAt), today);
      if (due !== day(current.dueDate)) { next.dueDate = toDate(due); changes.push({ field: "dueDate", from: day(current.dueDate), to: due }); }
    }
    // The same name, now taken from the list (or typed instead): nothing a reader sees changes, but it is still said
    const sourceOnly = changes.length === 0 && "equipmentId" in data && (data.equipmentId ?? null) !== (current.equipmentId ?? null);
    if (sourceOnly) changes.push({ field: "equipmentSource", from: current.equipmentId ? "From the list" : "Typed by hand", to: data.equipmentId ? "From the list" : "Typed by hand" });
    if (changes.length === 0) throw refuse(409, "Nothing was changed.", { code: "no_change" });

    const now = new Date(Math.max(Date.now(), new Date(requestVersion(current)).getTime() + 1));
    const versionHeld = (current as { requestUpdatedAt?: Date | null }).requestUpdatedAt;
    const res = await tx.workOrder.updateMany({
      // Only the request's own version is checked and moved; `updatedAt` (Step 2, status) is left alone
      where: { id, status: current.status, ...(versionHeld ? { requestUpdatedAt: versionHeld } : {}) },
      data: { ...next, requestUpdatedAt: now, updatedById: actor.id } as never,
    });
    if (res.count !== 1) throw stale();
    const action: WoEventAction = !open ? "corrected" : changesPriority ? "priority_changed" : "request_edited";
    const event = await recordEvent(tx, current, action, actor, changes, reason || null);

    // The task: the same row, rewritten in place. A finished task is never touched.
    const task = await taskOf(tx, current);
    const of = (field: string) => changes.find((c) => c.field === field);
    if (task && TASK_OPEN.includes(task.status) && (of("equipmentName") || of("problem") || of("dueDate"))) {
      const label = workOrderTaskLabel(current.reference, (next.equipmentName as string | undefined) ?? current.equipmentName, (next.problem as string | undefined) ?? current.problem);
      const taskData: Record<string, unknown> = {};
      const notes: string[] = [];
      if (label !== task.label) { taskData.label = label; notes.push("label updated"); }
      if (of("dueDate")) {
        const due = String(of("dueDate")!.to);
        taskData.dueDate = toDate(due);
        // Nobody is working on it: its status follows the new due date. In progress stays in progress.
        if (task.status !== "IN_PROGRESS") taskData.status = taskStatusForDue(due, today);
        notes.push(`due date ${formatDay(String(of("dueDate")!.from))} → ${formatDay(due)} (priority ${WO_PRIORITIES[current.priority] ?? current.priority} → ${WO_PRIORITIES[data.priority!] ?? data.priority})`);
      }
      if (Object.keys(taskData).length) {
        await tx.ruleInstance.update({ where: { id: task.id }, data: taskData as never });
        await tx.taskInstanceAudit.create({ data: { instanceId: task.id, action: "updated", userId: actor.id, note: `${current.reference} edited: ${notes.join("; ")}` } });
      }
    }
    return { now, changes, eventId: event.id, about: { ...current, ...next } as Wo, assigneeId: current.assigneeId };
  });
  await notifyUpdated(actor, out.about, out.assigneeId, out.eventId, out.changes);
  return { requestUpdatedAt: out.now.toISOString(), changed: out.changes.length, changes: out.changes };
}

// ── The equipment / area list ───────────────────────────────────────────────────

const mustEditEquipment = (actor: Actor) => { if (!workOrderCan.editEquipment(actor)) throw refuse(403, "Forbidden — supervisors and admins only"); };
const bumpList = (tx: Tx, facility: string, actor: Actor) =>
  tx.workOrderEquipmentList.upsert({ where: { facility }, create: { facility, version: 1, updatedById: actor.id, updatedAt: new Date() }, update: { version: { increment: 1 }, updatedById: actor.id, updatedAt: new Date() } });
const cleanName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The whole list, retired items included, for the editor. */
export async function listEquipment(actor: Actor) {
  mustEditEquipment(actor);
  const [items, lists] = await Promise.all([prisma.workOrderEquipment.findMany(), prisma.workOrderEquipmentList.findMany()]);
  return {
    facilities: [...WO_FACILITIES],
    items: items.sort((a, b) => a.facility.localeCompare(b.facility) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).map((e) => ({ id: e.id, facility: e.facility, name: e.name, retiredAt: e.retiredAt?.toISOString() ?? null })),
    versions: Object.fromEntries(lists.map((l) => [l.facility, l.version])),
  };
}

async function nameTaken(tx: Tx, facility: string, name: string, exceptId?: string) {
  const same = await tx.workOrderEquipment.findMany({ where: { facility, retiredAt: null } });
  return same.some((e) => e.id !== exceptId && e.name.toLowerCase() === name.toLowerCase());
}

export function addEquipment(actor: Actor, body: { facility?: unknown; name?: unknown } | null) {
  return write(async (tx) => {
    mustEditEquipment(actor);
    const facility = typeof body?.facility === "string" ? body.facility : "";
    const name = cleanName(body?.name);
    if (!(WO_FACILITIES as readonly string[]).includes(facility)) throw invalid([{ field: "facility", message: `Facility: choose ${WO_FACILITIES.join(" or ")}.` }]);
    if (!name || name.length > 200 || name.toLowerCase() === OTHER_EQUIPMENT) throw invalid([{ field: "name", message: "Name: enter the name of the equipment or area (200 characters at most)." }]);
    if (await nameTaken(tx, facility, name)) throw refuse(409, `"${name}" is already in the ${facility} list.`);
    const all = await tx.workOrderEquipment.findMany({ where: { facility } });
    const now = new Date();
    const row = await tx.workOrderEquipment.create({
      data: { facility, name, sortOrder: all.reduce((m, e) => Math.max(m, e.sortOrder), 0) + 1, retiredAt: null, retiredById: null, createdById: actor.id, updatedById: actor.id, createdAt: now, updatedAt: now },
    });
    await bumpList(tx, facility, actor);
    return { id: row.id };
  });
}

/** Rename, retire or bring back an item. Items are never deleted: past work orders keep pointing at them. */
export function updateEquipment(actor: Actor, id: string, body: { name?: unknown; retired?: unknown } | null) {
  return write(async (tx) => {
    mustEditEquipment(actor);
    const item = await tx.workOrderEquipment.findUnique({ where: { id } });
    if (!item) throw refuse(404, "That item was not found.");
    const data: Record<string, unknown> = {};
    if (body && "name" in body) {
      const name = cleanName(body.name);
      if (!name || name.length > 200 || name.toLowerCase() === OTHER_EQUIPMENT) throw invalid([{ field: "name", message: "Name: enter the name of the equipment or area (200 characters at most)." }]);
      if (await nameTaken(tx, item.facility, name, id)) throw refuse(409, `"${name}" is already in the ${item.facility} list.`);
      if (name !== item.name) data.name = name;
    }
    if (body && typeof body.retired === "boolean" && body.retired !== !!item.retiredAt) {
      if (!body.retired && (await nameTaken(tx, item.facility, (data.name as string) ?? item.name, id))) throw refuse(409, `"${item.name}" is already in the ${item.facility} list.`);
      Object.assign(data, body.retired ? { retiredAt: new Date(), retiredById: actor.id } : { retiredAt: null, retiredById: null });
    }
    if (Object.keys(data).length === 0) return { changed: 0 };
    await tx.workOrderEquipment.update({ where: { id }, data: { ...data, updatedById: actor.id, updatedAt: new Date() } });
    await bumpList(tx, item.facility, actor);
    return { changed: Object.keys(data).length };
  });
}

// ── Attachments: photos and PDFs of the problem and of the repair ───────────────
// Files live in the private Blob store and are only ever reached through the download route, which checks
// who is asking exactly as the record does. Adding and removing each write a line in the change log.

type Attachment = NonNullable<Awaited<ReturnType<Tx["workOrderAttachment"]["findUnique"]>>>;
const countOfKind = (tx: Tx, workOrderId: string, kind: string) => tx.workOrderAttachment.count({ where: { workOrderId, kind } });

async function listAttachments(tx: Tx, viewer: Viewer, wo: Wo): Promise<WorkOrderAttachmentRow[]> {
  const rows = await tx.workOrderAttachment.findMany({ where: { workOrderId: wo.id } });
  // The storage address is never sent to the browser
  return rows.sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime()).map((a) => ({
    id: a.id, kind: a.kind, fileName: a.fileName, fileSize: a.fileSize, mimeType: a.mimeType, description: a.description, uploadedAt: a.uploadedAt.toISOString(),
    uploadedByName: a.uploadedByName, canRemove: workOrderCan.removeAttachment(viewer, wo, a),
  }));
}

/** The checks shared by the token step and the recording step: the person may add this kind now, and the file is acceptable. */
async function mayAttach(tx: Tx, actor: Actor, workOrderId: string, input: WoAttachmentInput | null): Promise<Wo> {
  const wo = await load(tx, actor, workOrderId);
  const kind = typeof input?.kind === "string" ? input.kind : "";
  if (!(kind in WO_ATTACHMENT_KINDS)) throw refuse(400, "Choose what the file shows: the problem or the repair.");
  if (!workOrderCan.addAttachment(actor, wo, kind)) {
    throw refuse(403, !isOpenStatus(wo.status)
      ? `This work order is ${WO_STATUSES[wo.status].toLowerCase()}: no more files can be added to it.`
      : kind === "repair" ? "Photos of the repair are added by the person doing the work, once the work order is in progress." : "Only the requester or the person it is assigned to can add photos of the problem.");
  }
  const problem = woAttachmentProblem(input ?? {}, await countOfKind(tx, wo.id, kind));
  if (problem) throw refuse(400, problem);
  return wo;
}

/**
 * First check, before the browser is given a short-lived upload token: the person may add this kind of
 * file to this work order now, the type and size are allowed, the limit is not reached, and the file is
 * going into that work order's own folder. Returns the limits the token itself enforces.
 */
export function attachmentTokenOptions(actor: Actor, workOrderId: string, pathname: string, clientPayload: string | null) {
  let input: WoAttachmentInput | null = null;
  try { input = clientPayload ? JSON.parse(clientPayload) : null; } catch { input = null; }
  if (!input) throw refuse(400, "Missing upload details.");
  return write(async (tx) => {
    await mayAttach(tx, actor, workOrderId, input);
    if (!pathname.startsWith(woAttachmentFolder(workOrderId))) throw refuse(400, "The file is not being stored with its work order.");
    return { allowedContentTypes: [input!.mimeType as string], maximumSizeInBytes: ATTACHMENT_MAX_BYTES, addRandomSuffix: true };
  });
}

/** Second check, when the uploaded file is recorded on its work order. Writes the "file added" line of the change log with it. */
export function addAttachment(actor: Actor, workOrderId: string, body: (WoAttachmentInput & { fileUrl?: unknown }) | null) {
  return write(async (tx) => {
    const wo = await mayAttach(tx, actor, workOrderId, body);
    const pathname = woAttachmentPathname(body!.fileUrl, wo.id);
    if (!pathname) throw refuse(400, "That file was not uploaded for this work order.");
    const fileUrl = body!.fileUrl as string;
    if (await tx.workOrderAttachment.findUnique({ where: { fileUrl } })) throw refuse(409, "That file is already attached.");
    const description = typeof body!.description === "string" ? body!.description.trim() : "";
    const row = await tx.workOrderAttachment.create({
      data: {
        workOrderId: wo.id, kind: body!.kind as string, fileName: (body!.fileName as string).trim(), fileUrl, pathname, fileSize: body!.fileSize as number, mimeType: body!.mimeType as string,
        description, uploadedById: actor.id, uploadedByName: actor.name, uploadedAt: new Date(),
      },
    });
    await recordEvent(tx, wo, "attachment_added", actor, [{ field: "attachment", from: null, to: row.fileName }],
      `${WO_ATTACHMENT_KINDS[row.kind]}${description ? `: ${description}` : ""}${isOpenStatus(wo.status) ? "" : ` (added after the work order was ${WO_STATUSES[wo.status].toLowerCase()})`}`);
    return { id: row.id };
  });
}

/**
 * Removes a file: the person who added it (while the work order is open or in progress) or an admin.
 * The row is deleted with a line in the change log, and then the stored file itself is deleted.
 */
export async function removeAttachment(actor: Actor, workOrderId: string, attachmentId: string) {
  const removed = await write(async (tx) => {
    const wo = await load(tx, actor, workOrderId);
    const row = await tx.workOrderAttachment.findUnique({ where: { id: attachmentId } });
    if (!row || row.workOrderId !== wo.id) throw refuse(404, "File not found.");
    if (!workOrderCan.removeAttachment(actor, wo, row)) {
      throw refuse(403, isOpenStatus(wo.status) ? "Only the person who added this file, or an admin, can remove it." : `This work order is ${WO_STATUSES[wo.status].toLowerCase()}: only an admin can remove its files.`);
    }
    await tx.workOrderAttachment.delete({ where: { id: row.id } });
    await recordEvent(tx, wo, "attachment_removed", actor, [{ field: "attachment", from: row.fileName, to: null }], WO_ATTACHMENT_KINDS[row.kind] ?? row.kind);
    return row;
  });
  // The stored file goes too. If the store cannot be reached the removal still stands; the failure is logged.
  let fileDeleted = true;
  try { await del(removed.fileUrl); } catch (e) { fileDeleted = false; console.error("[work-orders] could not delete the stored file:", e instanceof Error ? e.message : e); }
  return { removed: removed.fileName, fileDeleted };
}

/** The stored file of an attachment, for the download route. 404 unless this person may see the work order it belongs to. */
export async function attachmentFile(viewer: Actor, workOrderId: string, attachmentId: string): Promise<Pick<Attachment, "fileUrl" | "fileName" | "mimeType">> {
  const wo = await load(prisma, viewer, workOrderId);
  const row = await prisma.workOrderAttachment.findUnique({ where: { id: attachmentId } });
  if (!row || row.workOrderId !== wo.id) throw refuse(404, "File not found.");
  return { fileUrl: row.fileUrl, fileName: row.fileName, mimeType: row.mimeType };
}

// ── PDF and CSV ─────────────────────────────────────────────────────────────────

/** The page layout of one work order's PDF and its file name. The browser turns the layout into the PDF file. Same visibility as the record. */
export async function workOrderPdf(viewer: Actor, id: string): Promise<{ html: string; filename: string }> {
  const row = await load(prisma, viewer, id);
  const [events, attachments] = await Promise.all([prisma.workOrderEvent.findMany({ where: { workOrderId: id } }), prisma.workOrderAttachment.findMany({ where: { workOrderId: id } })]);
  const ids = new Set<string>([row.signedById, row.repairedByUserId, row.cancelledById].filter((x): x is string => !!x));
  for (const e of events) for (const c of e.changes as unknown as Change[]) if (c.field === "repairedByUserId") for (const v of [c.from, c.to]) if (typeof v === "string") ids.add(v);
  const people = ids.size ? await prisma.user.findMany({ where: { id: { in: Array.from(ids) } }, select: { id: true, name: true } }) : [];
  const html = buildWorkOrderPdfHtml({
    record: serialize(row), names: Object.fromEntries(people.map((u) => [u.id, u.name])),
    attachments: attachments.sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime()).map((a) => ({ kind: a.kind, fileName: a.fileName, fileSize: a.fileSize, mimeType: a.mimeType, description: a.description, uploadedAt: a.uploadedAt.toISOString(), uploadedByName: a.uploadedByName })),
    events: events.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).map((e) => ({ action: e.action, userName: e.userName, createdAt: e.createdAt.toISOString(), changes: e.changes as unknown as Change[], note: e.note })),
    generatedAt: new Date().toISOString(), generatedBy: viewer.name,
  });
  return { html, filename: `${row.reference}.pdf` };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
/**
 * The CSV of the list. It starts from the work orders this person is allowed to see (the same query as
 * the list) and applies the list's own filter function to them, here on the server.
 */
export async function workOrderExport(viewer: Actor, filters: WorkOrderFilters): Promise<{ csv: string; filename: string }> {
  const today = getPacificToday();
  const visible = await prisma.workOrder.findMany(workOrderCan.viewAll(viewer) ? undefined : { where: { OR: [{ requestedById: viewer.id }, { assigneeId: viewer.id }] } });
  const allowed = visible.filter((w) => workOrderCan.view(viewer, w)).sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime() || b.reference.localeCompare(a.reference));
  const shown = new Set(filterWorkOrders(allowed.map(toRow), filters, viewer.id).map((r) => r.id));
  const rows = allowed.filter((w) => shown.has(w.id));
  const files = rows.length ? await prisma.workOrderAttachment.findMany({ where: { workOrderId: { in: rows.map((w) => w.id) } }, select: { workOrderId: true, kind: true } }) : [];
  const count = (id: string, kind: string) => files.filter((f) => f.workOrderId === id && f.kind === kind).length;
  const out: WorkOrderExportRow[] = rows.map((w) => ({
    reference: w.reference, facility: w.facility, requestType: w.requestType, equipmentName: w.equipmentName, problem: w.problem, priority: w.priority, status: w.status, dueDate: day(w.dueDate)!,
    overdue: isOverdue({ dueDate: day(w.dueDate)!, status: w.status }, today), requestedByName: w.requestedByName, requestedAt: w.requestedAt.toISOString(), assigneeName: w.assigneeName,
    startedAt: iso(w.startedAt), startDate: day(w.startDate), startTime: w.startTime, stopTime: w.stopTime, repairedByKind: w.repairedByKind, repairedByName: w.repairedByName,
    toolsAccounted: w.toolsAccounted, workDescription: w.workDescription, completedDate: day(w.completedDate), signatureName: w.signatureName, signedAt: iso(w.signedAt),
    cancelledAt: iso(w.cancelledAt), cancelReason: w.cancelReason, problemFiles: count(w.id, "problem"), repairFiles: count(w.id, "repair"),
  }));
  return { csv: workOrdersCsv(out), filename: workOrderExportFileName(today) };
}

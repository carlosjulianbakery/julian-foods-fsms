/**
 * Maintenance Work Orders — pure rules shared by the routes and the pages: who may do what, the fixed
 * lists, the due date of each priority, validation of the request (Step 1) and of the action (Step 2),
 * the list filters and the task's label. Nothing here touches the database.
 */
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, diffFields, formatDay, isIsoDay, type Change, type FieldValue } from "@/lib/quality";

// ── Fixed lists (stored value → label) ──────────────────────────────────────────

export const WO_FACILITIES = ["Julian Bakery", "624"] as const;
export const WO_STATUSES: Record<string, string> = { open: "Open", in_progress: "In progress", completed: "Completed", cancelled: "Cancelled / Void" };
export const WO_PRIORITIES: Record<string, string> = { high: "High", medium: "Medium", low: "Low" };
export const WO_PRIORITY_HINTS: Record<string, string> = { high: "same day", medium: "within the week", low: "within the month" };
export const WO_REQUEST_TYPES: Record<string, string> = { machinery_equipment: "Machinery / Equipment", facility: "Facility" };
export const WO_REPAIRED_BY: Record<string, string> = { internal: "Internal", external: "External" };
/** The value the equipment picker sends for "Other" (a name typed by hand). */
export const OTHER_EQUIPMENT = "other";

export const WORK_ORDER_FORM_KEY = "work_order";
/**
 * The window of a work order's task: open from the day the task is created (the day the order is opened)
 * until its due date. So a Medium or Low order shows on the calendar and in the assignee's My Tasks from
 * day one. A High order is created and due the same day: no window, exactly as before.
 */
export const WORK_ORDER_WINDOW_MODE = "FROM_CREATION";
export const WO_RULE_TITLE = "Maintenance work order";
export const isOpenStatus = (status: string) => status === "open" || status === "in_progress";

// ── Permissions: the ONE place that decides who may do what ─────────────────────

export interface Viewer { id: string; role: string | null | undefined }
export interface WorkOrderPeople { requestedById: string | null; assigneeId: string | null }

const isAdmin = (v: Viewer) => v.role === "ADMIN";
const isRequester = (v: Viewer, wo: WorkOrderPeople) => !!wo.requestedById && wo.requestedById === v.id;
const isAssignee = (v: Viewer, wo: WorkOrderPeople) => !!wo.assigneeId && wo.assigneeId === v.id;

export const workOrderCan = {
  /** Open a work order: any signed-in, active user. */
  create: (_v: Viewer) => true,
  /** See every work order: supervisors and admins. Everyone else sees only their own (requested by or assigned to them). */
  viewAll: (v: Viewer) => v.role === "SUPERVISOR" || v.role === "ADMIN",
  view: (v: Viewer, wo: WorkOrderPeople) => workOrderCan.viewAll(v) || isRequester(v, wo) || isAssignee(v, wo),
  /** Give the work order to someone else: the requester, the current assignee, or an admin. */
  reassign: (v: Viewer, wo: WorkOrderPeople) => isAdmin(v) || isRequester(v, wo) || isAssignee(v, wo),
  /** Start the work and fill in Step 2: the assignee; an admin may also do it. */
  work: (v: Viewer, wo: WorkOrderPeople) => isAdmin(v) || isAssignee(v, wo),
  /** Cancel / void, with a reason: the requester or an admin. */
  cancel: (v: Viewer, wo: WorkOrderPeople) => isAdmin(v) || isRequester(v, wo),
  /** Edit the equipment / area list: supervisors and admins. */
  editEquipment: (v: Viewer) => v.role === "SUPERVISOR" || v.role === "ADMIN",
  /**
   * Edit the request (problem, equipment, request type). While the work order is Open or In progress: the
   * person who requested it, or an admin. Once it is Completed or Cancelled it is locked: only an admin
   * may correct it, with a reason. The assignee never edits the request; a requester whose account was
   * deleted leaves only admins. The facility is not editable by anyone.
   */
  editRequest: (v: Viewer, wo: WorkOrderPeople & { status: string }) => (isOpenStatus(wo.status) ? isAdmin(v) || isRequester(v, wo) : isAdmin(v)),
  /** Change the priority (which moves the due date): an admin only, with a reason, while the work order is Open or In progress. */
  changePriority: (v: Viewer, wo: { status: string }) => isAdmin(v) && isOpenStatus(wo.status),
  /**
   * Add a file. Photos of the problem: the requester or the assignee, while the work order is open or in
   * progress. Photos of the repair: the assignee, during Step 2 (in progress). Once the work order is
   * Completed or Cancelled nothing more is added, except by an admin, who may always add.
   */
  addAttachment: (v: Viewer, wo: WorkOrderPeople & { status: string }, kind: string) =>
    isAdmin(v) || (kind === "problem" ? isOpenStatus(wo.status) && (isRequester(v, wo) || isAssignee(v, wo)) : kind === "repair" ? wo.status === "in_progress" && isAssignee(v, wo) : false),
  /** Remove a file: the person who added it, while the work order is open or in progress and they can still see it; an admin, always. */
  removeAttachment: (v: Viewer, wo: WorkOrderPeople & { status: string }, attachment: { uploadedById: string | null }) =>
    isAdmin(v) || (isOpenStatus(wo.status) && !!attachment.uploadedById && attachment.uploadedById === v.id && workOrderCan.view(v, wo)),
};

// ── Attachments ─────────────────────────────────────────────────────────────────

export const WO_ATTACHMENT_KINDS: Record<string, string> = { problem: "Photos of the problem", repair: "Photos of the repair" };
/** At most this many files of each kind on one work order. */
export const WO_ATTACHMENT_MAX_PER_KIND = 10;
/** Where a work order's files are stored. A recorded attachment must point inside its own work order's folder. */
export const woAttachmentFolder = (workOrderId: string) => `work-orders/${workOrderId}/`;
export function woAttachmentPathname(url: unknown, workOrderId: string): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname).replace(/^\//, "");
    return u.protocol === "https:" && u.hostname.endsWith(".blob.vercel-storage.com") && path.startsWith(woAttachmentFolder(workOrderId)) ? path : null;
  } catch { return null; }
}
export interface WoAttachmentInput { kind?: unknown; fileName?: unknown; fileSize?: unknown; mimeType?: unknown; description?: unknown }
/**
 * Why a file cannot be attached, in plain words; null when it can. Checked when the upload token is asked
 * for and again when the attachment is recorded. `countOfKind` is how many of that kind the work order already has.
 */
export function woAttachmentProblem(a: WoAttachmentInput, countOfKind: number): string | null {
  if (typeof a.kind !== "string" || !(a.kind in WO_ATTACHMENT_KINDS)) return "Choose what the file shows: the problem or the repair.";
  if (typeof a.fileName !== "string" || !a.fileName.trim()) return "The file has no name.";
  if (a.fileName.length > 200) return "The file name is too long (200 characters at most).";
  if (typeof a.mimeType !== "string" || !(a.mimeType in ATTACHMENT_TYPES)) return "That file type is not allowed. Use JPEG, PNG, WebP, HEIC or PDF.";
  if (typeof a.fileSize !== "number" || !Number.isInteger(a.fileSize) || a.fileSize <= 0) return "The file is empty.";
  if (a.fileSize > ATTACHMENT_MAX_BYTES) return "The file is too large (15 MB at most).";
  if (a.description !== undefined && a.description !== null && (typeof a.description !== "string" || a.description.length > 500)) return "The description is too long (500 characters at most).";
  if (countOfKind >= WO_ATTACHMENT_MAX_PER_KIND) return `This work order already has ${WO_ATTACHMENT_MAX_PER_KIND} files of that kind, the most allowed. Remove one first.`;
  return null;
}
export interface WorkOrderAttachmentRow {
  id: string; kind: string; fileName: string; fileSize: number | null; mimeType: string | null; description: string; uploadedAt: string; uploadedByName: string;
  /** Whether the person looking may remove it (decided on the server). */
  canRemove: boolean;
}
/** Files are only ever reached through this route, which checks who is asking; no storage address is on the page. */
export const woAttachmentHref = (workOrderId: string, attachmentId: string, download = false) => `/api/work-orders/${workOrderId}/attachments/${attachmentId}${download ? "?download=1" : ""}`;

// ── Notifications ───────────────────────────────────────────────────────────────

export const WO_NOTIFICATION_TYPES = ["WORK_ORDER_ASSIGNED", "WORK_ORDER_COMPLETED", "WORK_ORDER_CANCELLED", "WORK_ORDER_UPDATED"] as const;
export type WoNotificationType = (typeof WO_NOTIFICATION_TYPES)[number];
/**
 * The key that makes a notification unique: the kind of event, the work order, and the change-log entry
 * that caused it. A retry of the same event finds the key already there; a later reassignment to the
 * same person is a new change-log entry, so it notifies again.
 */
export const woNotificationKey = (type: WoNotificationType, workOrderId: string, eventId: string) => `${type}:${workOrderId}:${eventId}`;
/** Where a notification leads: a work order notification opens its work order; any other kind has no page of its own (null). */
export function notificationHref(n: { type: string; dedupeKey?: string | null }): string | null {
  if (!(WO_NOTIFICATION_TYPES as readonly string[]).includes(n.type)) return null;
  const id = (n.dedupeKey ?? "").split(":")[1];
  return id && /^[A-Za-z0-9_-]+$/.test(id) ? `/dashboard/work-orders/${id}` : "/dashboard/work-orders";
}

// ── Dates and times ─────────────────────────────────────────────────────────────

/** YYYY-MM-DD plus a number of days (calendar days; no clock involved, so daylight saving cannot shift it). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const PRIORITY_DAYS: Record<string, number> = { high: 0, medium: 7, low: 30 };
/** The due date of a work order opened on `today` (a Pacific date): High = that day, Medium = 7 days later, Low = 30 days later. */
export const dueDateFor = (priority: string, today: string) => addDays(today, PRIORITY_DAYS[priority] ?? 0);

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (v: unknown): v is string => typeof v === "string" && TIME.test(v);
/** 14:05 → 2:05 PM */
export function formatTime(t: string | null | undefined): string {
  if (!isTime(t)) return "—";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
/** Overdue: past its due date (Pacific) and still open or in progress. */
export const isOverdue = (wo: { dueDate: string; status: string }, today: string) => isOpenStatus(wo.status) && wo.dueDate < today;

/**
 * The due date after an admin changes the priority: counted from the day the work order was requested
 * (High = that day, Medium = 7 days later, Low = 30 days later), but never earlier than the day of the
 * change — raising the priority of last week's order makes it due today, not overdue since last week.
 */
export function priorityDueDate(priority: string, requestDay: string, today: string): string {
  const fromRequest = dueDateFor(priority, requestDay);
  return fromRequest < today ? today : fromRequest;
}

// ── The task ────────────────────────────────────────────────────────────────────

const short = (text: string, max: number) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
/** "WO-2026-001: Mixer 2 — belt slipping". It starts with the reference, so no two tasks ever share a label. */
export const workOrderTaskLabel = (reference: string, equipmentName: string, problem: string) => `${reference}: ${short(equipmentName, 50)} — ${short(problem, 60)}`;
export const workOrderTaskKey = (workOrderId: string) => `wo:${workOrderId}`;
/** The status of a task that nobody is working on, from its due date. */
export const taskStatusForDue = (due: string, today: string) => (due < today ? "OVERDUE" : due === today ? "DUE_TODAY" : "UPCOMING");
/** A task with any audit row other than its own creation has real history and is never deleted. */
export const taskHasRealHistory = (auditActions: readonly string[]) => auditActions.some((a) => a !== "created");

// ── Validation ──────────────────────────────────────────────────────────────────

export interface WoProblem { field: string; message: string }
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max + 1) : "");

export interface NewWorkOrder { facility: string; requestType: string; equipmentId: string | null; equipmentName: string; problem: string; priority: string; assigneeId: string }

/**
 * Step 1, the request. The date, the time and "requested by" are never read from the browser: the server
 * sets them. `equipmentId` is an item of the facility's list, or "other" with a name typed by hand.
 */
export function parseRequest(body: Record<string, unknown> | null | undefined): { data: NewWorkOrder; problems: WoProblem[] } {
  const b = body ?? {};
  const problems: WoProblem[] = [];
  const data: NewWorkOrder = {
    facility: str(b.facility, 60), requestType: str(b.requestType, 40), equipmentId: null, equipmentName: str(b.equipmentName, 200),
    problem: str(b.problem, 5000), priority: str(b.priority, 20), assigneeId: str(b.assigneeId, 60),
  };
  if (!(WO_FACILITIES as readonly string[]).includes(data.facility)) problems.push({ field: "facility", message: `Facility: choose ${WO_FACILITIES.join(" or ")}.` });
  if (!(data.requestType in WO_REQUEST_TYPES)) problems.push({ field: "requestType", message: "Request type: choose Machinery / Equipment or Facility." });
  const picked = str(b.equipmentId, 60);
  if (picked && picked !== OTHER_EQUIPMENT) data.equipmentId = picked;
  else if (!data.equipmentName) problems.push({ field: "equipmentName", message: "Equipment or area: choose one from the list, or choose Other and type its name." });
  if (data.equipmentName.length > 200) problems.push({ field: "equipmentName", message: "Equipment or area: the name is too long (200 characters at most)." });
  if (!data.problem) problems.push({ field: "problem", message: "Description of the problem: describe it." });
  if (data.problem.length > 5000) problems.push({ field: "problem", message: "Description of the problem: too long (5000 characters at most)." });
  if (!(data.priority in WO_PRIORITIES)) problems.push({ field: "priority", message: "Priority: choose High, Medium or Low." });
  if (!data.assigneeId) problems.push({ field: "assigneeId", message: "Assigned to: choose who will do the work (it can be you)." });
  return { data, problems };
}

// ── Editing the request after it was opened ─────────────────────────────────────

/** What an edit of the request may carry. The facility is not among them: it is never editable. */
export const REQUEST_EDIT_FIELDS = ["requestType", "equipmentId", "equipmentName", "problem", "priority"] as const;
export interface RequestEdit { requestType?: string; equipmentId?: string | null; equipmentName?: string; problem?: string; priority?: string }
/** Whether an edit must carry a written reason: always on a locked work order, and whenever the priority changes. */
export const editNeedsReason = (wo: { status: string }, changesPriority: boolean) => !isOpenStatus(wo.status) || changesPriority;

/**
 * Reads the request fields present in an edit. Only what was sent is read, so an edit of the problem
 * alone leaves the rest untouched. "other" or nothing as the equipment means a name typed by hand.
 */
export function parseRequestEdit(body: Record<string, unknown> | null | undefined): { data: RequestEdit; problems: WoProblem[] } {
  const b = body ?? {};
  const data: RequestEdit = {};
  const problems: WoProblem[] = [];
  if ("requestType" in b) {
    const v = str(b.requestType, 40);
    if (v in WO_REQUEST_TYPES) data.requestType = v; else problems.push({ field: "requestType", message: "Request type: choose Machinery / Equipment or Facility." });
  }
  if ("equipmentId" in b || "equipmentName" in b) {
    const picked = str(b.equipmentId, 60);
    if (picked && picked !== OTHER_EQUIPMENT) data.equipmentId = picked;
    else {
      const name = typeof b.equipmentName === "string" ? b.equipmentName.replace(/\s+/g, " ").trim() : "";
      if (!name) problems.push({ field: "equipmentName", message: "Equipment or area: choose one from the list, or choose Other and type its name." });
      else if (name.length > 200) problems.push({ field: "equipmentName", message: "Equipment or area: the name is too long (200 characters at most)." });
      else { data.equipmentId = null; data.equipmentName = name; }
    }
  }
  if ("problem" in b) {
    const v = typeof b.problem === "string" ? b.problem.trim() : "";
    if (!v) problems.push({ field: "problem", message: "Description of the problem: describe it." });
    else if (v.length > 5000) problems.push({ field: "problem", message: "Description of the problem: too long (5000 characters at most)." });
    else data.problem = v;
  }
  if ("priority" in b) {
    const v = str(b.priority, 20);
    if (v in WO_PRIORITIES) data.priority = v; else problems.push({ field: "priority", message: "Priority: choose High, Medium or Low." });
  }
  return { data, problems };
}
/** What the record page needs to offer the edit: decided on the server. */
export interface RequestEditState {
  /** This person may edit the request now. */
  allowed: boolean;
  /** This person may also change the priority (an admin, while the order is open). */
  priority: boolean;
  /** The work order is Completed or Cancelled: the edit is an admin's correction and needs a reason. */
  locked: boolean;
  /** The version of the request, sent back with the edit. Separate from the version Step 2 saves use. */
  version: string;
}

/** The fields of Step 2, the action. */
export const STEP2_FIELDS = ["startDate", "startTime", "stopTime", "repairedByKind", "repairedByUserId", "repairedByName", "toolsAccounted", "workDescription", "completedDate", "signatureName"] as const;
export type Step2Field = (typeof STEP2_FIELDS)[number];
export const STEP2_LABELS: Record<Step2Field, string> = {
  startDate: "Start date", startTime: "Start time", stopTime: "Stop time", repairedByKind: "Repaired by", repairedByUserId: "Repaired by (person)", repairedByName: "Repaired by (name)",
  toolsAccounted: "All tools accounted for and area cleared and cleaned", workDescription: "Description of work", completedDate: "Date work completed", signatureName: "Complete name (signature)",
};

/**
 * Reads the Step 2 fields present in a request body. Only shape is checked here (a date is a date, a
 * time is a time), so a half-filled draft can always be saved; what completion needs is checked by
 * `completionProblems`.
 */
export function parseStep2(body: Record<string, unknown> | null | undefined): { data: Partial<Record<Step2Field, FieldValue>>; problems: WoProblem[] } {
  const data: Partial<Record<Step2Field, FieldValue>> = {};
  const problems: WoProblem[] = [];
  for (const field of STEP2_FIELDS) {
    if (!body || !(field in body)) continue;
    const raw = body[field];
    const bad = (message: string) => problems.push({ field, message: `${STEP2_LABELS[field]}: ${message}` });
    const empty = raw === null || raw === "" || raw === undefined;
    if (field === "startDate" || field === "completedDate") { if (empty) data[field] = null; else if (isIsoDay(raw)) data[field] = raw; else bad("enter a valid date."); }
    else if (field === "startTime" || field === "stopTime") { if (empty) data[field] = null; else if (isTime(raw)) data[field] = raw; else bad("enter a valid time."); }
    else if (field === "repairedByKind") { if (empty) data[field] = null; else if (typeof raw === "string" && raw in WO_REPAIRED_BY) data[field] = raw; else bad("choose Internal or External."); }
    else if (field === "repairedByUserId") { if (empty) data[field] = null; else if (typeof raw === "string" && raw.length <= 60) data[field] = raw; else bad("is not valid."); }
    else if (field === "toolsAccounted") { if (empty) data[field] = null; else if (typeof raw === "boolean") data[field] = raw; else bad("choose Yes or No."); }
    else if (typeof raw !== "string" && !empty) bad("must be text.");
    else { const text = empty ? "" : (raw as string).trim(); if (text.length > (field === "workDescription" ? 5000 : 200)) bad("is too long."); else data[field] = text; }
  }
  return { data, problems };
}

export type Step2Values = Partial<Record<Step2Field, unknown>>;
const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** Problems with the dates and times as they stand, whether or not Step 2 is being completed. */
export function step2OrderProblems(s: Step2Values): WoProblem[] {
  const out: WoProblem[] = [];
  if (isIsoDay(s.startDate) && isIsoDay(s.completedDate)) {
    if (s.completedDate < s.startDate) out.push({ field: "completedDate", message: `Date work completed: it cannot be before the start date (${formatDay(s.startDate)}).` });
    else if (s.completedDate === s.startDate && isTime(s.startTime) && isTime(s.stopTime) && s.stopTime < s.startTime) {
      out.push({ field: "stopTime", message: `Stop time: it cannot be before the start time (${formatTime(s.startTime)}) when the work started and finished on the same day.` });
    }
  }
  return out;
}

/**
 * What still stops Step 2 from being submitted, by field, in plain words. Empty = it can be completed.
 * "No" to the tools question always blocks: the work order stays In progress until the answer is Yes.
 */
export function completionProblems(s: Step2Values): WoProblem[] {
  const out: WoProblem[] = [];
  const need = (field: Step2Field, message: string) => { if (blank(s[field])) out.push({ field, message }); };
  need("startDate", "Start date: enter the date the work started.");
  need("startTime", "Start time: enter the time the work started.");
  need("stopTime", "Stop time: enter the time the work stopped.");
  if (blank(s.repairedByKind)) out.push({ field: "repairedByKind", message: "Repaired by: choose Internal or External." });
  else if (s.repairedByKind === "external" && blank(s.repairedByName)) out.push({ field: "repairedByName", message: "Repaired by: enter the name or company." });
  else if (s.repairedByKind === "internal" && blank(s.repairedByUserId) && blank(s.repairedByName)) out.push({ field: "repairedByName", message: "Repaired by: choose the person, or type the name." });
  if (s.toolsAccounted !== true) {
    out.push({
      field: "toolsAccounted",
      message: s.toolsAccounted === false
        ? "Tools and area: the answer is No. Count the tools and clear and clean the area, then answer Yes. The work order stays In progress until then."
        : "Tools and area: answer whether all tools are accounted for and the area is cleared and cleaned.",
    });
  }
  need("workDescription", "Description of work: describe what was done.");
  need("completedDate", "Date work completed: enter the date.");
  need("signatureName", "Complete name: type your full name as your signature.");
  return [...out, ...step2OrderProblems(s)];
}

// ── The list ────────────────────────────────────────────────────────────────────

export interface WorkOrderRow {
  id: string; reference: string; facility: string; requestType: string; equipmentName: string; problem: string; priority: string; status: string; dueDate: string;
  requestedById: string | null; requestedByName: string; requestedAt: string; assigneeId: string | null; assigneeName: string; completedDate: string | null; updatedAt: string;
}
export interface WorkOrderFilters { status?: string; priority?: string; requestType?: string; facility?: string; assignedToMe?: boolean; requestedByMe?: boolean; showCancelled?: boolean }

/** Cancelled work orders are hidden unless asked for (or unless the status filter asks for them). */
export function filterWorkOrders(rows: WorkOrderRow[], f: WorkOrderFilters, viewerId: string): WorkOrderRow[] {
  return rows.filter((r) =>
    (f.showCancelled || f.status === "cancelled" || r.status !== "cancelled") &&
    (!f.status || r.status === f.status) &&
    (!f.priority || r.priority === f.priority) &&
    (!f.requestType || r.requestType === f.requestType) &&
    (!f.facility || r.facility === f.facility) &&
    (!f.assignedToMe || r.assigneeId === viewerId) &&
    (!f.requestedByMe || r.requestedById === viewerId),
  );
}

/** The facility a new work order starts on: where this person last opened one; else where they own the most task rules; else none. */
export function defaultFacility(lastWorkOrderFacility: string | null | undefined, ownedRuleFacilities: readonly string[]): string {
  const known = (f: string | null | undefined): f is string => !!f && (WO_FACILITIES as readonly string[]).includes(f);
  if (known(lastWorkOrderFacility)) return lastWorkOrderFacility;
  const counts = new Map<string, number>();
  for (const f of ownedRuleFacilities) if (known(f)) counts.set(f, (counts.get(f) ?? 0) + 1);
  const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  // A tie is not a "usual" facility: the person chooses
  return ranked.length === 0 || (ranked.length > 1 && ranked[0][1] === ranked[1][1]) ? "" : ranked[0][0];
}

// ── The change log ──────────────────────────────────────────────────────────────

export type WoEventAction = "created" | "started" | "draft_saved" | "completed" | "reassigned" | "cancelled" | "task_completed" | "attachment_added" | "attachment_removed"
  | "request_edited" | "priority_changed" | "corrected";
export const WO_ACTION_LABELS: Record<WoEventAction, string> = {
  created: "Created", started: "Started", draft_saved: "Step 2 saved", completed: "Completed", reassigned: "Reassigned", cancelled: "Cancelled / voided", task_completed: "Task completed",
  attachment_added: "File added", attachment_removed: "File removed", request_edited: "Request edited", priority_changed: "Priority changed", corrected: "Corrected by an admin",
};
/** The actions that are an edit of the request after it was opened. */
export const REQUEST_EDIT_ACTIONS: readonly string[] = ["request_edited", "priority_changed", "corrected"];
export const WO_FIELD_LABELS: Record<string, string> = {
  ...STEP2_LABELS, status: "Status", assignee: "Assigned to", priority: "Priority", dueDate: "Due date", cancelReason: "Reason", facility: "Facility", requestType: "Request type",
  equipmentName: "Equipment or area", problem: "Problem", task: "Task", attachment: "File", equipmentSource: "Equipment chosen",
};
/** A change as the log shows it: "Status: Open → In progress". */
export function describeWoChange(c: Change, names: Record<string, string> = {}): string {
  const show = (v: FieldValue): string => {
    if (v === null) return "(empty)";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (c.field === "status") return WO_STATUSES[v] ?? v;
    if (c.field === "priority") return WO_PRIORITIES[v] ?? v;
    if (c.field === "requestType") return WO_REQUEST_TYPES[v] ?? v;
    if (c.field === "repairedByKind") return WO_REPAIRED_BY[v] ?? v;
    if (c.field === "repairedByUserId") return names[v] ?? v;
    if (c.field === "startTime" || c.field === "stopTime") return formatTime(v);
    if (["dueDate", "startDate", "completedDate"].includes(c.field)) return formatDay(v);
    return v;
  };
  return `${WO_FIELD_LABELS[c.field] ?? c.field}: ${show(c.from)} → ${show(c.to)}`;
}
export { diffFields };
export type { Change, FieldValue };

/**
 * Shipping Form — pure rules shared by the routes and the pages: who may do what, the fixed lists, the
 * temperature limits, what a shipment needs before it can be submitted, the list filters and the change
 * log's wording. Nothing here touches the database. A shipment is a log entry: it has no task and no rule.
 */
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, diffFields, formatDay, isIsoDay, type Change, type FieldValue } from "@/lib/quality";

// ── Fixed lists (stored value → label) ──────────────────────────────────────────

/** The kind used in quality_counters and in the reference: SHIP-2026-001. */
export const SHIP_REFERENCE_KIND = "SHIP";
export const SHIP_STATUSES: Record<string, string> = { draft: "Draft", submitted: "Submitted", void: "Void" };
export const TRANSPORT_TYPES: Record<string, string> = { refrigerated: "Refrigerated", frozen: "Frozen", room_temperature: "Room Temperature" };
export const PO_STATUSES: Record<string, string> = { full: "Full PO Shipped", partial: "Partial PO Shipped (add detail in Notes)" };
/** The value the carrier picker sends for "Other" (a name typed by hand). */
export const OTHER_CARRIER = "other";

export const VEHICLE_CHECKS = [
  { field: "vehicleClean", label: "Vehicle is Clean" },
  { field: "vehicleOdorFree", label: "Free of Odor" },
  { field: "vehicleInsectFree", label: "Free of Insects" },
  { field: "vehicleContaminationFree", label: "Free of Contamination Risk" },
] as const;
export const DOCUMENT_CHECKS = [
  { field: "docInvoice", label: "Invoice" },
  { field: "docCoa", label: "COA Included / Extension Letter" },
  { field: "docBol", label: "BOL / Packing Slip" },
  { field: "docShippingVerification", label: "Shipping Verification" },
  { field: "docReleased", label: "Product approved for release by Production Manager (if product is stored in 3021, proceed to mark as Released)" },
  { field: "docQuantitiesMatch", label: "Product and quantities match Invoice" },
] as const;
/** The ten boxes: four of the vehicle inspection and six of the attached documentation. */
export const CHECK_FIELDS: string[] = [...VEHICLE_CHECKS, ...DOCUMENT_CHECKS].map((c) => c.field);

// ── Temperature ─────────────────────────────────────────────────────────────────

/** Refrigerated product: a reading above this warns (FDA Food Code cold holding, 41°F). */
export const REFRIGERATED_MAX_F = 41;
/** Frozen product: a reading above this warns (0°F). */
export const FROZEN_MAX_F = 0;
export const TEMPERATURE_UNIT = "F";
/** The limit that applies to a transport type; null when no reading is taken (Room Temperature, or nothing chosen). */
export const temperatureLimitFor = (transportType: unknown): number | null => (transportType === "refrigerated" ? REFRIGERATED_MAX_F : transportType === "frozen" ? FROZEN_MAX_F : null);
export const TEMPERATURE_HINTS: Record<string, string> = {
  refrigerated: `Limit: ${REFRIGERATED_MAX_F}°F or below (FDA Food Code cold holding). A higher reading is a warning and needs an explanation; it does not stop the shipment.`,
  frozen: `Limit: ${FROZEN_MAX_F}°F or below. A higher reading is a warning and needs an explanation; it does not stop the shipment.`,
};

const TEMPERATURE = /^[+-]?\d{1,3}(\.\d)?$/;
/**
 * Reads a temperature in °F as typed: a number with one decimal at most ("41", "41.0", "-2", "38.5").
 * Empty is no reading. Anything else is refused in plain words.
 */
export function parseTemperature(raw: unknown): { value: number | null; problem: string | null } {
  if (raw === null || raw === undefined || raw === "") return { value: null, problem: null };
  const text = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "x") : typeof raw === "string" ? raw.trim() : "x";
  if (text === "") return { value: null, problem: null };
  if (!TEMPERATURE.test(text)) return { value: null, problem: "Temperature: enter a number in °F with one decimal at most, for example 38 or 38.5." };
  const value = Number(text);
  return { value: value === 0 ? 0 : value, problem: null };
}
export const formatTemperature = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : `${v}°F`);

// ── Permissions: the ONE place that decides who may do what ─────────────────────

export interface Viewer { id: string; role: string | null | undefined }
const isAdmin = (v: Viewer) => v.role === "ADMIN";

export const shippingCan = {
  /** Use the Shipping area at all: any signed-in, active user. (That the account is active is checked where the session is read.) */
  use: (v: Viewer | null | undefined): v is Viewer => !!v && !!v.id,
  /** Start a shipment, and see every shipment: any user. */
  create: (v: Viewer) => shippingCan.use(v),
  viewAll: (v: Viewer) => shippingCan.use(v),
  /** Fill in ANY draft, whoever started it, and submit it: any user. Two people at once are kept apart by the stale-save check. */
  editDraft: (v: Viewer) => shippingCan.use(v),
  submit: (v: Viewer) => shippingCan.use(v),
  /** Discard a draft: the person who started it, or an admin. */
  discardDraft: (v: Viewer, record: { createdById: string | null }) => isAdmin(v) || (!!record.createdById && record.createdById === v.id),
  /** Correct a submitted shipment (with a reason), or void it (with a reason): admins only. */
  correct: (v: Viewer) => isAdmin(v),
  void: (v: Viewer) => isAdmin(v),
  /** Edit the carrier list: supervisors and admins. */
  editCarriers: (v: Viewer) => v.role === "SUPERVISOR" || v.role === "ADMIN",
  /**
   * Add or remove a photo or PDF. While the shipment is a draft: any user. Once it is submitted it is
   * locked: only an admin. Once it is void: nobody, admins included.
   */
  changeAttachments: (v: Viewer, record: { status: string }) => (record.status === "draft" ? shippingCan.use(v) : record.status === "submitted" ? isAdmin(v) : false),
  /** The PDF of a shipment: any user, once it is submitted (or void). A draft has no PDF. */
  pdf: (v: Viewer, record: { status: string }) => shippingCan.use(v) && record.status !== "draft",
  /** The CSV of the log: any user (they see every shipment anyway). */
  exportCsv: (v: Viewer) => shippingCan.use(v),
};

// ── Attachments: photos and PDFs of a shipment ──────────────────────────────────

/** At most this many files on one shipment. */
export const SHIP_ATTACHMENT_MAX = 10;
/** Where a shipment's files are stored. A recorded attachment must point inside its own shipment's folder. */
export const shipAttachmentFolder = (recordId: string) => `shipping/${recordId}/`;
export function shipAttachmentPathname(url: unknown, recordId: string): string | null {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname).replace(/^\//, "");
    return u.protocol === "https:" && u.hostname.endsWith(".blob.vercel-storage.com") && path.startsWith(shipAttachmentFolder(recordId)) ? path : null;
  } catch { return null; }
}
export interface ShipAttachmentInput { fileName?: unknown; fileSize?: unknown; mimeType?: unknown; description?: unknown }
/**
 * Why a file cannot be attached, in plain words; null when it can. Checked when the upload token is asked
 * for and again when the attachment is recorded. `count` is how many files the shipment already has.
 */
export function shipAttachmentProblem(a: ShipAttachmentInput, count: number): string | null {
  if (typeof a.fileName !== "string" || !a.fileName.trim()) return "The file has no name.";
  if (a.fileName.length > 200) return "The file name is too long (200 characters at most).";
  if (typeof a.mimeType !== "string" || !(a.mimeType in ATTACHMENT_TYPES)) return "That file type is not allowed. Use JPEG, PNG, WebP, HEIC or PDF.";
  if (typeof a.fileSize !== "number" || !Number.isInteger(a.fileSize) || a.fileSize <= 0) return "The file is empty.";
  if (a.fileSize > ATTACHMENT_MAX_BYTES) return "The file is too large (15 MB at most).";
  if (a.description !== undefined && a.description !== null && (typeof a.description !== "string" || a.description.length > 500)) return "The description is too long (500 characters at most).";
  if (count >= SHIP_ATTACHMENT_MAX) return `This shipment already has ${SHIP_ATTACHMENT_MAX} files, the most allowed. Remove one first.`;
  return null;
}
export interface ShipAttachmentRow {
  id: string; fileName: string; fileSize: number | null; mimeType: string | null; description: string; uploadedAt: string; uploadedByName: string;
  /** Whether the person looking may remove it (decided on the server). */
  canRemove: boolean;
}
/** Files are only ever reached through this route, which checks who is asking; no storage address is on the page. */
export const shipAttachmentHref = (recordId: string, attachmentId: string, download = false) => `/api/shipping/${recordId}/attachments/${attachmentId}${download ? "?download=1" : ""}`;
/** "Pictures taken and submitted" on the paper form: here it follows from the files attached. */
export const picturesLabel = (count: number) => (count === 0 ? "Pictures: none attached" : `Pictures: ${count} attached`);
/** Why a shipment needs attention, in words: for the record and the PDF. */
export function attentionReasons(r: { uncheckedCount: number; poStatus: string | null; temperatureOutOfRange: boolean; temperatureF?: unknown; temperatureLimitF?: unknown }): string[] {
  return [
    ...(r.uncheckedCount > 0 ? [`${r.uncheckedCount} ${r.uncheckedCount === 1 ? "box is" : "boxes are"} not checked`] : []),
    ...(r.temperatureOutOfRange ? [`Temperature out of range${r.temperatureF !== undefined && r.temperatureF !== null ? ` (${r.temperatureF}°F, limit ${r.temperatureLimitF}°F)` : ""}`] : []),
    ...(r.poStatus === "partial" ? ["Partial PO shipped"] : []),
  ];
}

// ── The fields ──────────────────────────────────────────────────────────────────

/** Single-line text fields and the most characters each takes. */
const LINE_FIELDS: Record<string, number> = { carrierName: 200, customerName: 200, invoiceNumber: 100, customerPo: 100, employeeName: 200 };
/** Free text that keeps its line breaks. */
const LONG_FIELDS: Record<string, number> = { notes: 5000, explanation: 5000 };
/** Everything a person fills in, in the order the form shows it. */
export const SHIP_FIELDS: string[] = [
  "dateShipped", "carrierId", "carrierName", "customerName", "invoiceNumber", "customerPo", "employeeName",
  ...VEHICLE_CHECKS.map((c) => c.field), "transportType", "temperatureF", ...DOCUMENT_CHECKS.map((c) => c.field), "poStatus", "notes", "explanation",
];
/** What the server works out from those and stores with them. */
export const DERIVED_FIELDS: string[] = ["temperatureLimitF", "temperatureOutOfRange", "uncheckedCount", "needsAttention"];
export const SHIP_LABELS: Record<string, string> = {
  dateShipped: "Date shipped", carrierId: "Carrier (from the list)", carrierName: "Freight carrier", customerName: "Customer name", invoiceNumber: "Customer invoice #", customerPo: "Customer PO #",
  employeeName: "Employee name", notes: "Notes", explanation: "Explanation", transportType: "Transport type", temperatureF: "Temperature", poStatus: "PO shipment status",
  temperatureLimitF: "Temperature limit used", temperatureOutOfRange: "Temperature out of range", uncheckedCount: "Boxes not ticked", needsAttention: "Needs attention",
  status: "Status", reference: "Reference", voidReason: "Reason", attachment: "File",
  ...Object.fromEntries([...VEHICLE_CHECKS, ...DOCUMENT_CHECKS].map((c) => [c.field, c.label])),
};

export interface ShipProblem { field: string; message: string }
export type ShipValues = Record<string, unknown>;
const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/**
 * Reads the fields present in a request body. Only shape is checked (a date is a date, a box is ticked or
 * not, the temperature is a number), so a half-filled draft can always be saved; what a submit needs is
 * checked by `submitProblems`. "other" or nothing as the carrier means a name typed by hand.
 */
export function parseShipFields(body: Record<string, unknown> | null | undefined): { data: Record<string, FieldValue | number>; problems: ShipProblem[] } {
  const data: Record<string, FieldValue | number> = {};
  const problems: ShipProblem[] = [];
  for (const field of SHIP_FIELDS) {
    if (!body || !(field in body)) continue;
    const raw = body[field];
    const empty = raw === null || raw === undefined || raw === "";
    const bad = (message: string) => problems.push({ field, message: `${SHIP_LABELS[field]}: ${message}` });
    if (field === "dateShipped") { if (empty) data[field] = null; else if (isIsoDay(raw)) data[field] = raw; else bad("enter a valid date."); }
    else if (field === "carrierId") { if (empty || raw === OTHER_CARRIER) data[field] = null; else if (typeof raw === "string" && raw.length <= 60) data[field] = raw; else bad("is not valid."); }
    else if (field === "transportType") { if (empty) data[field] = null; else if (typeof raw === "string" && raw in TRANSPORT_TYPES) data[field] = raw; else bad("choose Refrigerated, Frozen or Room Temperature."); }
    else if (field === "poStatus") { if (empty) data[field] = null; else if (typeof raw === "string" && raw in PO_STATUSES) data[field] = raw; else bad("choose Full PO Shipped or Partial PO Shipped."); }
    else if (field === "temperatureF") { const t = parseTemperature(raw); if (t.problem) problems.push({ field, message: t.problem }); else data[field] = t.value; }
    else if (CHECK_FIELDS.includes(field)) { if (typeof raw === "boolean") data[field] = raw; else bad("must be ticked or not ticked."); }
    else if (!empty && typeof raw !== "string") bad("must be text.");
    else {
      const long = field in LONG_FIELDS;
      const text = empty ? "" : long ? (raw as string).trim() : (raw as string).replace(/\s+/g, " ").trim();
      if (text.length > (long ? LONG_FIELDS[field] : LINE_FIELDS[field])) bad(`is too long (${long ? LONG_FIELDS[field] : LINE_FIELDS[field]} characters at most).`); else data[field] = text;
    }
  }
  return { data, problems };
}

export interface Derived {
  /** The reading that is stored: none for Room Temperature, whatever was typed before. */
  temperatureF: number | null;
  temperatureLimitF: number | null;
  temperatureOutOfRange: boolean;
  uncheckedCount: number;
  needsAttention: boolean;
  /** A written explanation is needed: a box is not ticked, or the temperature is above its limit. */
  explanationRequired: boolean;
}
/** What follows from the values as they stand: the limit used, whether the reading is above it, how many boxes are not ticked. */
export function derive(v: ShipValues): Derived {
  const limit = temperatureLimitFor(v.transportType);
  const temperatureF = limit === null ? null : parseTemperature(v.temperatureF).value;
  const temperatureOutOfRange = temperatureF !== null && limit !== null && temperatureF > limit;
  const uncheckedCount = CHECK_FIELDS.filter((f) => v[f] !== true).length;
  return {
    temperatureF, temperatureLimitF: limit, temperatureOutOfRange, uncheckedCount,
    needsAttention: uncheckedCount > 0 || v.poStatus === "partial" || temperatureOutOfRange,
    explanationRequired: uncheckedCount > 0 || temperatureOutOfRange,
  };
}

/**
 * What still stops a shipment from being submitted, by field, in plain words. Empty = it can be submitted.
 * An unticked box or a high temperature never stops it by itself: it asks for a written explanation.
 */
export function submitProblems(v: ShipValues, today: string): ShipProblem[] {
  const out: ShipProblem[] = [];
  const d = derive(v);
  if (blank(v.dateShipped)) out.push({ field: "dateShipped", message: "Date shipped: enter the date." });
  else if (!isIsoDay(v.dateShipped)) out.push({ field: "dateShipped", message: "Date shipped: enter a valid date." });
  else if (v.dateShipped > today) out.push({ field: "dateShipped", message: `Date shipped: it cannot be in the future (today is ${formatDay(today)}).` });
  if (blank(v.carrierName)) out.push({ field: "carrierName", message: "Freight carrier: choose one from the list, or choose Other and type its name." });
  if (blank(v.customerName)) out.push({ field: "customerName", message: "Customer name: enter the customer." });
  if (blank(v.invoiceNumber)) out.push({ field: "invoiceNumber", message: "Customer invoice #: enter the invoice number." });
  if (blank(v.employeeName)) out.push({ field: "employeeName", message: "Employee name: enter who prepared the shipment." });
  const temperature = parseTemperature(v.temperatureF);
  if (blank(v.transportType)) out.push({ field: "transportType", message: "Transport type: choose Refrigerated, Frozen or Room Temperature." });
  else if (d.temperatureLimitF !== null && temperature.problem) out.push({ field: "temperatureF", message: temperature.problem });
  else if (d.temperatureLimitF !== null && d.temperatureF === null) out.push({ field: "temperatureF", message: `Temperature: enter the reading in °F (required for ${TRANSPORT_TYPES[v.transportType as string] ?? "this transport type"}).` });
  if (blank(v.poStatus)) out.push({ field: "poStatus", message: "PO shipment status: choose Full PO Shipped or Partial PO Shipped." });
  else if (v.poStatus === "partial" && blank(v.notes)) out.push({ field: "notes", message: "Notes: a partial PO needs the detail of what was shipped and what is still to come." });
  if (d.explanationRequired && blank(v.explanation)) {
    const why = [d.uncheckedCount > 0 ? `${d.uncheckedCount} ${d.uncheckedCount === 1 ? "box is" : "boxes are"} not ticked` : "", d.temperatureOutOfRange ? `the temperature is above ${d.temperatureLimitF}°F` : ""].filter(Boolean).join(" and ");
    out.push({ field: "explanation", message: `Explanation: ${why}. Write why; the shipment can still be submitted.` });
  }
  return out;
}

// ── Matching text: customers and invoice numbers ────────────────────────────────

/** Two spellings are the same when they differ only in capitals and spaces. */
export const matchKey = (v: unknown) => (typeof v === "string" ? v.toLowerCase().replace(/\s+/g, "") : "");
/** Customer names to suggest: one per customer whatever the capitals or spaces, in its most recent spelling, A to Z. */
export function customerSuggestions(rows: { customerName: string; at: string | null }[]): string[] {
  const latest = new Map<string, { name: string; at: string }>();
  for (const r of rows) {
    const key = matchKey(r.customerName);
    if (!key) continue;
    const at = r.at ?? "";
    const seen = latest.get(key);
    if (!seen || at >= seen.at) latest.set(key, { name: r.customerName.replace(/\s+/g, " ").trim(), at });
  }
  return Array.from(latest.values()).map((x) => x.name).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
}
export interface DuplicateRow { id: string; reference: string | null; status: string; dateShipped: string | null; customerName: string }

// ── The list ────────────────────────────────────────────────────────────────────

export const LIST_DEFAULT_DAYS = 90;
export const LIST_PAGE_SIZE = 50;
export interface ShipmentRow {
  id: string; reference: string | null; status: string; dateShipped: string | null; carrierName: string; customerName: string; invoiceNumber: string; customerPo: string; employeeName: string;
  transportType: string | null; temperatureF: number | null; temperatureOutOfRange: boolean; uncheckedCount: number; poStatus: string | null; needsAttention: boolean;
  createdById: string | null; createdByName: string; createdAt: string; updatedAt: string; submittedAt: string | null; canDiscard: boolean;
}
export interface ShipFilters { from?: string; to?: string; q?: string; carrier?: string; status?: string; attention?: boolean; page?: number }

/** YYYY-MM-DD plus a number of days (calendar days; no clock involved). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** The first day the list shows when no "from" date is given: 90 days back from today (Pacific). */
export const defaultFrom = (today: string) => addDays(today, -LIST_DEFAULT_DAYS);

/** The filters as they travel in the address. Only those that are set are sent. */
export function shipFiltersQuery(f: ShipFilters = {}): string {
  const q = new URLSearchParams();
  for (const key of ["from", "to", "q", "carrier", "status"] as const) { const v = f[key]?.trim(); if (v) q.set(key, v); }
  if (f.attention) q.set("attention", "1");
  if (f.page && f.page > 1) q.set("page", String(f.page));
  return q.toString();
}
/** Reads the filters back on the server. Anything that is not a known filter is ignored; a bad date is dropped. */
export function parseShipFilters(q: URLSearchParams): ShipFilters {
  const f: ShipFilters = {};
  for (const key of ["from", "to"] as const) { const v = q.get(key)?.trim(); if (v && isIsoDay(v)) f[key] = v; }
  for (const key of ["q", "carrier"] as const) { const v = q.get(key)?.trim(); if (v) f[key] = v.slice(0, 200); }
  const status = q.get("status")?.trim();
  if (status && status in SHIP_STATUSES) f.status = status;
  if (["1", "true"].includes(q.get("attention") ?? "")) f.attention = true;
  const page = Number(q.get("page"));
  if (Number.isInteger(page) && page > 1) f.page = page;
  return f;
}
/** Search (customer, invoice number, PO, reference), carrier and "needs attention". The dates and the status are applied in the query. */
export function matchesShipFilters(r: Pick<ShipmentRow, "reference" | "status" | "carrierName" | "customerName" | "invoiceNumber" | "customerPo" | "needsAttention">, f: ShipFilters): boolean {
  const q = (f.q ?? "").trim().toLowerCase();
  if (q && ![r.customerName, r.invoiceNumber, r.customerPo, r.reference ?? ""].some((t) => t.toLowerCase().includes(q))) return false;
  if (f.carrier && matchKey(r.carrierName) !== matchKey(f.carrier)) return false;
  // A draft is unfinished by definition: "needs attention" is about shipments that were submitted
  if (f.attention && (r.status === "draft" || !r.needsAttention)) return false;
  return true;
}
/** The small flags a row shows. */
export function flagsOf(r: { uncheckedCount: number; poStatus: string | null; temperatureOutOfRange: boolean }): { key: string; label: string }[] {
  return [
    ...(r.uncheckedCount > 0 ? [{ key: "unchecked", label: `${r.uncheckedCount} not ticked` }] : []),
    ...(r.poStatus === "partial" ? [{ key: "partial", label: "Partial PO" }] : []),
    ...(r.temperatureOutOfRange ? [{ key: "temperature", label: "Temp. out of range" }] : []),
  ];
}
/** How old a draft is, in whole days: "started today", "1 day old", "12 days old". */
export function draftAge(createdAt: string, now: string): string {
  const days = Math.max(0, Math.floor((new Date(now).getTime() - new Date(createdAt).getTime()) / 86_400_000));
  return days === 0 ? "started today" : days === 1 ? "1 day old" : `${days} days old`;
}

// ── The change log ──────────────────────────────────────────────────────────────

export type ShipEventAction = "created" | "draft_edited" | "submitted" | "corrected" | "voided" | "attachment_added" | "attachment_removed";
export const SHIP_ACTION_LABELS: Record<ShipEventAction, string> = {
  created: "Draft started", draft_edited: "Draft edited", submitted: "Submitted", corrected: "Corrected", voided: "Voided", attachment_added: "File added", attachment_removed: "File removed",
};
/** A change as the log shows it: "Temperature: 38°F → 43.5°F". */
export function describeShipChange(c: Change): string {
  const show = (v: FieldValue): string => {
    if (v === null) return "(empty)";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (c.field === "status") return SHIP_STATUSES[v] ?? v;
    if (c.field === "transportType") return TRANSPORT_TYPES[v] ?? v;
    if (c.field === "poStatus") return PO_STATUSES[v] ?? v;
    if (c.field === "dateShipped") return formatDay(v);
    if (c.field === "temperatureF" || c.field === "temperatureLimitF") return `${v}°F`;
    return v;
  };
  return `${SHIP_LABELS[c.field] ?? c.field}: ${show(c.from)} → ${show(c.to)}`;
}
export { diffFields };
export type { Change, FieldValue };

// ── The form in the browser ─────────────────────────────────────────────────────

/** The values of the form as the browser holds them: text, ticked or not, and the temperature exactly as typed. */
export type FormValues = Record<string, string | boolean | null>;
/** A stored shipment as form values. */
export function formValues(record: Record<string, unknown>): FormValues {
  return Object.fromEntries(SHIP_FIELDS.map((f) => {
    const v = record[f];
    if (f === "temperatureF") return [f, v === null || v === undefined ? "" : String(v)];
    if (CHECK_FIELDS.includes(f)) return [f, v === true];
    return [f, typeof v === "string" ? v : null];
  }));
}
/** What the browser sends: every field, except a temperature that is not a number yet (it is shown as a problem and not sent). */
export function fieldsPayload(values: FormValues): Record<string, unknown> {
  const out: Record<string, unknown> = Object.fromEntries(SHIP_FIELDS.map((f) => [f, values[f] ?? null]));
  if (parseTemperature(values.temperatureF).problem) delete out.temperatureF;
  return out;
}

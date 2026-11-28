/**
 * Maintenance Work Orders — the CSV export. Pure: the filters as they travel in the export link, and the
 * columns. The file format (BOM, quoting, formula-injection protection) is the Quality area's own
 * `csvCell` / `toCsv`, used as they are. The route applies the filters again on the server, over the
 * work orders the person is allowed to see.
 */
import { formatDay, formatMoment, formatMomentDay } from "@/lib/quality";
import { csvOf, type Column } from "@/lib/quality-export";
import { WO_PRIORITIES, WO_REPAIRED_BY, WO_REQUEST_TYPES, WO_STATUSES, formatTime, type WorkOrderFilters } from "@/lib/work-orders";

const TEXT_FILTERS = ["status", "priority", "requestType", "facility"] as const;
const FLAG_FILTERS = ["assignedToMe", "requestedByMe", "showCancelled"] as const;

/** The export address for the list as it is filtered right now. Only the filters that are set are sent. */
export function workOrderExportHref(f: WorkOrderFilters = {}): string {
  const q = new URLSearchParams();
  for (const key of TEXT_FILTERS) { const v = f[key]?.trim(); if (v) q.set(key, v); }
  for (const key of FLAG_FILTERS) if (f[key]) q.set(key, "1");
  const query = q.toString();
  return `/api/work-orders/export${query ? `?${query}` : ""}`;
}
/** Reads the filters back on the server. Anything that is not a known filter (a list of ids, for example) is ignored. */
export function parseWorkOrderFilters(q: URLSearchParams): WorkOrderFilters {
  const f: WorkOrderFilters = {};
  for (const key of TEXT_FILTERS) { const v = q.get(key)?.trim(); if (v) f[key] = v.slice(0, 100); }
  for (const key of FLAG_FILTERS) if (["1", "true"].includes(q.get(key) ?? "")) f[key] = true;
  return f;
}
/** work-orders-2026-11-28.csv — the date is today in Pacific time. */
export const workOrderExportFileName = (pacificToday: string) => `work-orders-${pacificToday}.csv`;

export interface WorkOrderExportRow {
  reference: string; facility: string; requestType: string; equipmentName: string; problem: string; priority: string; status: string; dueDate: string; overdue: boolean;
  requestedByName: string; requestedAt: string; assigneeName: string; startedAt: string | null; startDate: string | null; startTime: string | null; stopTime: string | null;
  repairedByKind: string | null; repairedByName: string; toolsAccounted: boolean | null; workDescription: string; completedDate: string | null; signatureName: string; signedAt: string | null;
  cancelledAt: string | null; cancelReason: string | null; problemFiles: number; repairFiles: number;
}
const day = (iso: string | null | undefined) => (iso ? formatDay(iso) : "");
const label = (map: Record<string, string>, v: string | null | undefined) => (v ? map[v] ?? v : "");

export const WORK_ORDER_COLUMNS: Column<WorkOrderExportRow>[] = [
  { label: "Reference", value: (r) => r.reference },
  { label: "Facility", value: (r) => r.facility },
  { label: "Request type", value: (r) => label(WO_REQUEST_TYPES, r.requestType) },
  { label: "Equipment or area", value: (r) => r.equipmentName },
  { label: "Problem", value: (r) => r.problem },
  { label: "Priority", value: (r) => label(WO_PRIORITIES, r.priority) },
  { label: "Status", value: (r) => label(WO_STATUSES, r.status) },
  { label: "Due date", value: (r) => day(r.dueDate) },
  { label: "Overdue", value: (r) => r.overdue },
  { label: "Requested by", value: (r) => r.requestedByName },
  { label: "Requested date", value: (r) => formatMomentDay(r.requestedAt) },
  { label: "Requested time (PT)", value: (r) => formatMoment(r.requestedAt).split(", ")[1]?.replace(" PT", "") ?? "" },
  { label: "Assigned to", value: (r) => r.assigneeName },
  { label: "Started", value: (r) => (r.startedAt ? formatMomentDay(r.startedAt) : "") },
  { label: "Start date", value: (r) => day(r.startDate) },
  { label: "Start time", value: (r) => (r.startTime ? formatTime(r.startTime) : "") },
  { label: "Stop time", value: (r) => (r.stopTime ? formatTime(r.stopTime) : "") },
  { label: "Repaired by", value: (r) => (r.repairedByKind ? `${WO_REPAIRED_BY[r.repairedByKind] ?? r.repairedByKind}: ${r.repairedByName}` : "") },
  { label: "Tools accounted for and area cleaned", value: (r) => r.toolsAccounted },
  { label: "Description of work", value: (r) => r.workDescription },
  { label: "Date work completed", value: (r) => day(r.completedDate) },
  { label: "Signature", value: (r) => r.signatureName },
  { label: "Signed date", value: (r) => (r.signedAt ? formatMomentDay(r.signedAt) : "") },
  { label: "Cancelled date", value: (r) => (r.cancelledAt ? formatMomentDay(r.cancelledAt) : "") },
  { label: "Cancel reason", value: (r) => r.cancelReason ?? "" },
  { label: "Photos of the problem", value: (r) => r.problemFiles },
  { label: "Photos of the repair", value: (r) => r.repairFiles },
];
export const workOrdersCsv = (rows: WorkOrderExportRow[]) => csvOf(WORK_ORDER_COLUMNS, rows);

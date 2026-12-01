/**
 * Shipping Form — the CSV export of the log. Pure: the export link for the filters as they are, and the
 * columns. The file format (BOM, quoting, formula-injection protection) is the Quality area's own
 * `csvCell` / `toCsv`, used as they are. The route applies the filters on the server, with the same
 * function the list uses; the browser never says which shipments to export.
 */
import { formatDay, formatMoment, formatMomentDay } from "@/lib/quality";
import { csvOf, type Column } from "@/lib/quality-export";
import { DOCUMENT_CHECKS, PO_STATUSES, SHIP_STATUSES, TRANSPORT_TYPES, VEHICLE_CHECKS, shipFiltersQuery, type ShipFilters } from "@/lib/shipping";

/** The export address for the list as it is filtered right now. The page number is not part of it: the file holds every page. */
export function shipExportHref(f: ShipFilters = {}): string {
  const query = shipFiltersQuery({ ...f, page: undefined });
  return `/api/shipping/export${query ? `?${query}` : ""}`;
}
/** shipping-2026-12-01.csv — the date is today in Pacific time. */
export const shipExportFileName = (pacificToday: string) => `shipping-${pacificToday}.csv`;

export interface ShipExportRow {
  reference: string | null; status: string; dateShipped: string | null; carrierName: string; customerName: string; invoiceNumber: string; customerPo: string; employeeName: string;
  transportType: string | null; temperatureF: number | null; temperatureLimitF: number | null; temperatureOutOfRange: boolean;
  /** The ten boxes, by field name. */
  checks: Record<string, boolean>;
  uncheckedCount: number; poStatus: string | null; explanation: string; notes: string; needsAttention: boolean; attachments: number;
  submittedByName: string; submittedAt: string | null; correctedAt: string | null; voidedAt: string | null; voidReason: string | null;
}
const label = (map: Record<string, string>, v: string | null | undefined) => (v ? map[v] ?? v : "");
const momentDay = (iso: string | null) => (iso ? formatMomentDay(iso) : "");
const momentTime = (iso: string | null) => (iso ? formatMoment(iso).split(", ")[1]?.replace(" PT", "") ?? "" : "");

export const SHIP_COLUMNS: Column<ShipExportRow>[] = [
  { label: "Reference", value: (r) => r.reference ?? "" },
  { label: "Status", value: (r) => label(SHIP_STATUSES, r.status) },
  { label: "Date shipped", value: (r) => (r.dateShipped ? formatDay(r.dateShipped) : "") },
  { label: "Freight carrier", value: (r) => r.carrierName },
  { label: "Customer name", value: (r) => r.customerName },
  { label: "Customer invoice #", value: (r) => r.invoiceNumber },
  { label: "Customer PO #", value: (r) => r.customerPo },
  { label: "Employee name", value: (r) => r.employeeName },
  { label: "Transport type", value: (r) => label(TRANSPORT_TYPES, r.transportType) },
  { label: "Temperature (F)", value: (r) => r.temperatureF },
  { label: "Temperature limit (F)", value: (r) => r.temperatureLimitF },
  { label: "Temperature out of range", value: (r) => r.temperatureOutOfRange },
  ...[...VEHICLE_CHECKS, ...DOCUMENT_CHECKS].map((c): Column<ShipExportRow> => ({ label: c.label, value: (r) => r.checks[c.field] === true })),
  { label: "Boxes not checked", value: (r) => r.uncheckedCount },
  { label: "PO shipment status", value: (r) => label(PO_STATUSES, r.poStatus) },
  { label: "Explanation", value: (r) => r.explanation },
  { label: "Notes", value: (r) => r.notes },
  { label: "Needs attention", value: (r) => r.needsAttention },
  { label: "Attachments", value: (r) => r.attachments },
  { label: "Submitted by", value: (r) => r.submittedByName },
  { label: "Submitted date", value: (r) => momentDay(r.submittedAt) },
  { label: "Submitted time (PT)", value: (r) => momentTime(r.submittedAt) },
  { label: "Corrected date", value: (r) => momentDay(r.correctedAt) },
  { label: "Voided date", value: (r) => momentDay(r.voidedAt) },
  { label: "Void reason", value: (r) => r.voidReason ?? "" },
];
export const shipmentsCsv = (rows: ShipExportRow[]) => csvOf(SHIP_COLUMNS, rows);

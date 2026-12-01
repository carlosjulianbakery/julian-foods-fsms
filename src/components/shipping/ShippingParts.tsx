"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { formatDay, formatMoment } from "@/lib/quality";
import { SHIP_ACTION_LABELS, SHIP_STATUSES, describeShipChange, flagsOf, type Change, type DuplicateRow, type ShipEventAction } from "@/lib/shipping";

export interface ShipEventRow { id: string; action: string; userName: string; createdAt: string; changes: Change[]; note: string | null }

const STATUS_TONE: Record<string, string> = { draft: "bg-amber-100 text-amber-800", submitted: "bg-emerald-100 text-emerald-800", void: "bg-gray-200 text-gray-600 line-through" };
export const StatusBadge = ({ status }: { status: string }) => (
  <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_TONE[status] ?? "bg-gray-100 text-gray-600"}`} data-status={status}>{SHIP_STATUSES[status] ?? status}</span>
);

const FLAG_TONE: Record<string, string> = { unchecked: "bg-amber-100 text-amber-800", partial: "bg-blue-100 text-blue-800", temperature: "bg-red-100 text-red-800" };
/** The small flags of a shipment: boxes not ticked, partial PO, temperature out of range. */
export function Flags({ row }: { row: { uncheckedCount: number; poStatus: string | null; temperatureOutOfRange: boolean } }) {
  return <>{flagsOf(row).map((f) => <span key={f.key} data-flag={f.key} className={`text-[10px] font-bold rounded px-1.5 py-0.5 ${FLAG_TONE[f.key]}`}>{f.label}</span>)}</>;
}

/** Other shipments with the same invoice number. A warning only: it never stops anything. */
export function DuplicateWarning({ duplicates, invoiceNumber }: { duplicates: DuplicateRow[]; invoiceNumber: string }) {
  if (duplicates.length === 0) return null;
  return (
    <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-sm text-amber-900" data-warning="duplicate-invoice">
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        <p className="font-semibold">Invoice {invoiceNumber} is also on {duplicates.length === 1 ? "another shipment" : `${duplicates.length} other shipments`}. This is only a warning.</p>
        <ul className="mt-1 space-y-0.5">
          {duplicates.map((d) => (
            <li key={d.id} data-duplicate={d.reference ?? "draft"}>
              <Link href={`/dashboard/shipping/${d.id}`} className="underline font-mono">{d.reference ?? "Draft"}</Link>
              {" · "}shipped {formatDay(d.dateShipped)}{d.customerName ? ` · ${d.customerName}` : ""}{d.status === "draft" ? " · not submitted yet" : ""}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The change log, newest first: when, who, what, and each field's old and new value. */
export function ChangeLog({ events }: { events: ShipEventRow[] }) {
  return (
    <section className="card p-4 space-y-2" data-change-log>
      <h2 className="text-sm font-bold text-gray-900">Change log</h2>
      {events.length === 0 && <p className="text-sm text-gray-400">Nothing yet.</p>}
      <ol className="space-y-2">
        {events.map((e) => (
          <li key={e.id} className="border-l-2 border-gray-200 pl-3" data-event={e.action}>
            <p className="text-xs text-gray-500">
              <span className="font-mono">{formatMoment(e.createdAt)}</span> · <span className="font-medium text-gray-700">{e.userName || "Unknown"}</span> ·{" "}
              <span className="font-semibold text-gray-900">{SHIP_ACTION_LABELS[e.action as ShipEventAction] ?? e.action}</span>
            </p>
            {e.note && <p className="text-xs text-gray-700 italic">{e.note}</p>}
            {e.changes.length > 0 && <ul className="text-xs text-gray-600 mt-0.5 space-y-0.5">{e.changes.map((c) => <li key={c.field}>{describeShipChange(c)}</li>)}</ul>}
          </li>
        ))}
      </ol>
    </section>
  );
}

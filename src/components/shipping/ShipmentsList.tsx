"use client";

import { useState } from "react";
import { DateInput } from "@/components/DateInput";
import { Flags, StatusBadge } from "@/components/shipping/ShippingParts";
import { formatDay, formatMomentDay } from "@/lib/quality";
import { SHIP_STATUSES, draftAge, type ShipFilters, type ShipmentRow } from "@/lib/shipping";
import { shipExportHref } from "@/lib/shipping-export";

const INPUT = "input text-base md:text-sm min-h-[44px] block mt-0.5 w-full";

export interface ShipmentsListData {
  records: ShipmentRow[]; drafts: ShipmentRow[]; total: number; page: number; pages: number; pageSize: number;
  range: { from: string; to: string | null; defaultDays: number; isDefault: boolean }; today: string; now: string;
}
export interface ShipmentsListProps {
  data: ShipmentsListData;
  filters: ShipFilters;
  /** Changing a filter asks the server again: the filtering is done there. */
  onFilters: (patch: Partial<ShipFilters>) => void;
  /** Carrier names to offer in the filter. */
  carriers: string[];
  onOpen: (id: string) => void;
  onDiscard: (id: string) => void;
  busy?: boolean;
  /** For tests: the draft whose "Discard?" confirmation starts open. */
  initialConfirm?: string | null;
}

/** The log of shipments: drafts first (with their age), then submitted and void shipments, newest first. Rows are cards, so it reads the same on a phone, an iPad and a desktop. */
export function ShipmentsList({ data, filters: f, onFilters, carriers, onOpen, onDiscard, busy, initialConfirm = null }: ShipmentsListProps) {
  const [confirm, setConfirm] = useState<string | null>(initialConfirm);
  return (
    <div className="space-y-3">
      <div className="card p-3 space-y-2" data-filters="shipping">
        <label className="block text-[11px] font-medium text-gray-500">Search (customer, invoice #, PO #, reference)
          <input type="search" className={INPUT} value={f.q ?? ""} onChange={(e) => onFilters({ q: e.target.value, page: 1 })} data-filter="q" />
        </label>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <label className="block text-[11px] font-medium text-gray-500">Shipped from
            <DateInput className={INPUT} value={f.from ?? ""} onChange={(v) => onFilters({ from: v, page: 1 })} />
          </label>
          <label className="block text-[11px] font-medium text-gray-500">Shipped to
            <DateInput className={INPUT} value={f.to ?? ""} onChange={(v) => onFilters({ to: v, page: 1 })} />
          </label>
          <label className="block text-[11px] font-medium text-gray-500">Carrier
            <select className={INPUT} value={f.carrier ?? ""} onChange={(e) => onFilters({ carrier: e.target.value, page: 1 })} data-filter="carrier">
              <option value="">All</option>{carriers.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="block text-[11px] font-medium text-gray-500">Status
            <select className={INPUT} value={f.status ?? ""} onChange={(e) => onFilters({ status: e.target.value, page: 1 })} data-filter="status">
              <option value="">All</option>{Object.entries(SHIP_STATUSES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <label className="inline-flex items-center gap-2 text-sm text-gray-700 min-h-[44px]">
            <input type="checkbox" className="w-5 h-5" checked={!!f.attention} onChange={(e) => onFilters({ attention: e.target.checked, page: 1 })} data-filter="attention" /> Needs attention
          </label>
          {/* The file holds what these filters show, every page of it: the same filters are applied again on the server. Drafts are left out unless Status is Draft. */}
          <a href={shipExportHref(f)} data-export="shipping" className="btn-secondary text-sm inline-flex items-center min-h-[44px]">Export CSV</a>
          <span className="text-xs text-gray-500 ml-auto" data-range>
            {data.range.isDefault ? `Shipped in the last ${data.range.defaultDays} days (since ${formatDay(data.range.from)}). Set the dates to see older shipments.` : `Shipped ${formatDay(data.range.from)} to ${data.range.to ? formatDay(data.range.to) : "today"}.`}
          </span>
        </div>
      </div>

      {data.drafts.length > 0 && (
        <section className="space-y-2" data-list="drafts">
          <h2 className="text-sm font-bold text-gray-900">Drafts ({data.drafts.length}) <span className="font-normal text-gray-500">not submitted yet</span></h2>
          <ul className="space-y-2">
            {data.drafts.map((r) => (
              <li key={r.id} className="card p-3 border-amber-200 bg-amber-50/40" data-draft={r.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status="draft" />
                  <span className="text-xs font-semibold text-amber-900" data-age>{draftAge(r.createdAt, data.now)}</span>
                  <span className="text-xs text-gray-500 ml-auto">Started {formatMomentDay(r.createdAt)} by {r.createdByName || "—"}</span>
                </div>
                <p className="text-sm text-gray-900 mt-1">{r.customerName || "No customer yet"}{r.invoiceNumber ? ` · Invoice ${r.invoiceNumber}` : ""}{r.carrierName ? ` · ${r.carrierName}` : ""}</p>
                <div className="flex flex-wrap items-center gap-3 mt-2">
                  <button type="button" className="btn-primary text-sm min-h-[44px]" onClick={() => onOpen(r.id)} data-open={r.id}>Continue</button>
                  {r.canDiscard && confirm !== r.id && <button type="button" disabled={busy} className="text-sm font-medium text-red-700 underline min-h-[44px]" onClick={() => setConfirm(r.id)} data-discard={r.id}>Discard</button>}
                  {r.canDiscard && confirm === r.id && (
                    <span className="inline-flex flex-wrap items-center gap-3 text-sm" data-confirm-discard={r.id}>
                      Discard this draft? It is deleted.
                      <button type="button" disabled={busy} className="font-semibold text-red-700 underline min-h-[44px]" onClick={() => { onDiscard(r.id); setConfirm(null); }}>Yes, discard</button>
                      <button type="button" className="underline text-gray-600 min-h-[44px]" onClick={() => setConfirm(null)}>Keep</button>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-gray-900">Shipments <span className="font-normal text-gray-500" data-count>({data.total})</span></h2>
        {data.records.length === 0 ? <div className="card p-6 text-center text-sm text-gray-500" data-empty>{f.status === "draft" ? "Only drafts are shown." : "No shipments match. Widen the dates or clear the filters."}</div> : (
          <ul className="space-y-2" data-list="shipments">
            {data.records.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} data-row={r.reference ?? r.id} className={`card w-full text-left p-3 hover:bg-gray-50 ${r.status === "void" ? "opacity-60" : ""}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-gray-900">{r.reference}</span>
                    <StatusBadge status={r.status} />
                    <Flags row={r} />
                    <span className="text-xs text-gray-500 ml-auto">Shipped {formatDay(r.dateShipped)}</span>
                  </div>
                  <p className="text-sm font-medium text-gray-900 mt-1">{r.customerName}</p>
                  <p className="text-xs text-gray-500 mt-0.5">Invoice {r.invoiceNumber || "—"}{r.customerPo ? ` · PO ${r.customerPo}` : ""} · {r.carrierName || "—"} · {r.employeeName || "—"}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
        {data.pages > 1 && (
          <div className="flex items-center justify-between gap-2" data-pages>
            <button type="button" disabled={busy || data.page <= 1} className="btn-secondary text-sm min-h-[44px] disabled:opacity-50" onClick={() => onFilters({ page: data.page - 1 })}>Newer</button>
            <span className="text-xs text-gray-500">Page {data.page} of {data.pages} · {data.total} shipments</span>
            <button type="button" disabled={busy || data.page >= data.pages} className="btn-secondary text-sm min-h-[44px] disabled:opacity-50" onClick={() => onFilters({ page: data.page + 1 })}>Older</button>
          </div>
        )}
      </section>
    </div>
  );
}

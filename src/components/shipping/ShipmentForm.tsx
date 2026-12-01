"use client";

import { useState } from "react";
import { Problems } from "@/components/work-orders/WorkOrderParts";
import { DuplicateWarning, StatusBadge } from "@/components/shipping/ShippingParts";
import { ShipmentAttachments } from "@/components/shipping/ShipmentAttachments";
import { ShipmentFields } from "@/components/shipping/ShipmentFields";
import { formatMoment } from "@/lib/quality";
import { submitProblems, type DuplicateRow, type FormValues, type ShipAttachmentRow, type ShipProblem } from "@/lib/shipping";

export interface ShipmentFormProps {
  values: FormValues;
  onChange: (patch: FormValues) => void;
  carriers: { id: string; name: string }[];
  customers: string[];
  /** Today in Pacific time, YYYY-MM-DD. */
  today: string;
  createdByName: string;
  createdAt: string;
  duplicates: DuplicateRow[];
  /** "Saving…", "Saved", or why the last save did not go through. */
  saveText?: string;
  busy?: boolean;
  error?: string;
  /** What the server refused, if anything. */
  problems?: ShipProblem[];
  canDiscard: boolean;
  onSubmit: () => void;
  onDiscard: () => void;
  /** For tests: the "Discard?" confirmation starts open. */
  initialConfirmDiscard?: boolean;
  /** The draft's id. With it the photos section is shown: files can be attached before submitting. */
  recordId?: string;
  attachments?: ShipAttachmentRow[];
  canChangeFiles?: boolean;
  fileBusy?: boolean;
  onUpload?: (file: File, description: string) => void;
  onRemoveAttachment?: (attachmentId: string) => void;
}
const nothing = () => {};

/** A shipment while it is a draft: the fields (saved as you go), what is still missing, Submit and Discard. */
export function ShipmentForm(p: ShipmentFormProps) {
  const [confirm, setConfirm] = useState(!!p.initialConfirmDiscard);
  const missing = submitProblems(p.values, p.today);
  return (
    <div className="space-y-4" data-form="shipment">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-gray-900">New shipment</h1>
        <StatusBadge status="draft" />
        <span className="text-xs text-gray-500" data-save-state>{p.saveText || "Changes are saved as you go."}</span>
      </div>
      <p className="text-xs text-gray-500">Started {formatMoment(p.createdAt)} by {p.createdByName || "—"}. It gets its SHIP number when it is submitted.</p>
      <DuplicateWarning duplicates={p.duplicates} invoiceNumber={typeof p.values.invoiceNumber === "string" ? p.values.invoiceNumber : ""} />
      <Problems error={p.error} problems={p.problems} />

      <ShipmentFields values={p.values} onChange={p.onChange} carriers={p.carriers} customers={p.customers} today={p.today} />
      {p.recordId && (
        <ShipmentAttachments recordId={p.recordId} attachments={p.attachments ?? []} canAdd={!!p.canChangeFiles} busy={p.fileBusy} onUpload={p.onUpload ?? nothing} onRemove={p.onRemoveAttachment ?? nothing} />
      )}

      {missing.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-sm text-amber-900" data-missing={missing.length}>
          <p className="font-semibold">Before this shipment can be submitted:</p>
          <ul className="list-disc pl-6 mt-1 space-y-0.5">{missing.map((m) => <li key={m.field + m.message} data-missing-field={m.field}>{m.message}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-col md:flex-row gap-2">
        <button type="button" disabled={p.busy || missing.length > 0} data-action="submit" className="btn-primary text-base md:text-sm min-h-[48px] px-5 disabled:opacity-50" onClick={p.onSubmit}>
          {p.busy ? "Working…" : "Submit shipment"}
        </button>
        {p.canDiscard && !confirm && (
          <button type="button" disabled={p.busy} data-action="discard" className="text-sm min-h-[44px] px-3 rounded-lg border border-red-200 text-red-700 font-medium hover:bg-red-50 md:ml-auto" onClick={() => setConfirm(true)}>Discard draft</button>
        )}
        {p.canDiscard && confirm && (
          <span className="inline-flex flex-wrap items-center gap-3 text-sm md:ml-auto" data-confirm-discard>
            Discard this draft? It is deleted{(p.attachments?.length ?? 0) > 0 ? `, with its ${p.attachments!.length === 1 ? "file" : `${p.attachments!.length} files`},` : ""} and cannot be brought back.
            <button type="button" disabled={p.busy} className="font-semibold text-red-700 underline min-h-[44px]" onClick={p.onDiscard}>Yes, discard</button>
            <button type="button" className="underline text-gray-600 min-h-[44px]" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        )}
      </div>
      <p className="text-[11px] text-gray-500">Once submitted, a shipment is locked. Only an admin can correct it afterwards, with a reason.</p>
    </div>
  );
}

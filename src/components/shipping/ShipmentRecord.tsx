"use client";

import { useState } from "react";
import { AlertTriangle, FileDown } from "lucide-react";
import { Field, INPUT, Problems, ReadValue } from "@/components/work-orders/WorkOrderParts";
import { ChangeLog, DuplicateWarning, Flags, StatusBadge, type ShipEventRow } from "@/components/shipping/ShippingParts";
import { ShipmentAttachments } from "@/components/shipping/ShipmentAttachments";
import { ShipmentFields } from "@/components/shipping/ShipmentFields";
import { formatDay, formatMoment } from "@/lib/quality";
import { DOCUMENT_CHECKS, PO_STATUSES, SHIP_FIELDS, TRANSPORT_TYPES, VEHICLE_CHECKS, diffFields, formValues, formatTemperature, attentionReasons, submitProblems, type DuplicateRow, type FormValues, type ShipAttachmentRow, type ShipProblem } from "@/lib/shipping";

const text = (v: unknown) => (typeof v === "string" ? v : "");

export interface ShipmentRecordProps {
  record: Record<string, unknown>;
  events: ShipEventRow[];
  duplicates: DuplicateRow[];
  can: { correct: boolean; void: boolean };
  carriers: { id: string; name: string }[];
  customers: string[];
  /** Today in Pacific time, YYYY-MM-DD. */
  today: string;
  busy?: boolean;
  error?: string;
  problems?: ShipProblem[];
  onCorrect: (values: FormValues, reason: string) => void;
  onVoid: (reason: string) => void;
  /** For tests: which panel starts open. */
  initialPanel?: "correct" | "void" | null;
  /** The shipment's photos and PDFs. When given, the files section is shown. */
  attachments?: ShipAttachmentRow[];
  /** Whether the person looking may add or remove files now (an admin on a submitted shipment; nobody on a void one). */
  canChangeFiles?: boolean;
  fileBusy?: boolean;
  onUpload?: (file: File, description: string) => void;
  onRemoveAttachment?: (attachmentId: string) => void;
  /** Downloads the shipment as a PDF. The button is shown when this is given and the shipment is not a draft. */
  onDownloadPdf?: () => void;
  pdfBusy?: boolean;
}
const nothing = () => {};

function CheckList({ title, name, items, record }: { title: string; name: string; items: readonly { field: string; label: string }[]; record: Record<string, unknown> }) {
  return (
    <section className="card p-4 space-y-2" data-section={name}>
      <h2 className="text-sm font-bold text-gray-900">{title}</h2>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.field} className="flex items-start gap-2 text-sm" data-check={i.field} data-ticked={record[i.field] === true ? "true" : "false"}>
            <span className={`shrink-0 w-14 text-center text-[11px] font-bold rounded px-1 py-0.5 ${record[i.field] === true ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{record[i.field] === true ? "YES" : "NOT TICKED"}</span>
            <span className="text-gray-900">{i.label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A submitted (or void) shipment: read-only. An admin can correct it or void it, each with a reason. */
export function ShipmentRecord(p: ShipmentRecordProps) {
  const r = p.record;
  const status = text(r.status);
  const [panel, setPanel] = useState<"correct" | "void" | null>(p.initialPanel ?? null);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<FormValues>(() => formValues(r));
  const changed = diffFields(formValues(r), draft, SHIP_FIELDS).length;
  const missing = panel === "correct" ? submitProblems(draft, p.today) : [];
  const row = { uncheckedCount: Number(r.uncheckedCount ?? 0), poStatus: (r.poStatus as string | null) ?? null, temperatureOutOfRange: r.temperatureOutOfRange === true };
  const reasons = status === "draft" ? [] : attentionReasons({ ...row, temperatureF: r.temperatureF, temperatureLimitF: r.temperatureLimitF });

  return (
    <div className="space-y-4" data-record="shipment">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold font-mono text-gray-900">{text(r.reference) || "Draft"}</h1>
        <StatusBadge status={status} />
        <Flags row={row} />
        {p.onDownloadPdf && status !== "draft" && (
          <button type="button" data-download-pdf disabled={p.pdfBusy} onClick={p.onDownloadPdf}
            className="ml-auto inline-flex items-center gap-1 text-sm px-3 min-h-[44px] rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50 disabled:opacity-50">
            <FileDown className="w-4 h-4" /> {p.pdfBusy ? "Preparing the PDF…" : "Download PDF"}
          </button>
        )}
      </div>
      {reasons.length > 0 && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2" data-attention>Needs attention: {reasons.join("; ")}.</p>}
      {status === "void" && (
        <div className="bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-700" data-banner="void">
          <b>VOID</b> on {formatMoment(text(r.voidedAt))}. Reason: {text(r.voidReason) || "—"}. It is kept for the record and is read-only.
        </div>
      )}
      {status !== "draft" && (
        <p className="text-xs text-gray-500" data-submitted>
          Submitted {formatMoment(text(r.submittedAt))} by {text(r.submittedByName) || "—"}.{r.correctedAt ? ` Last corrected ${formatMoment(text(r.correctedAt))}.` : ""} This record is locked.
        </p>
      )}
      <DuplicateWarning duplicates={p.duplicates} invoiceNumber={text(r.invoiceNumber)} />
      <Problems error={p.error} problems={p.problems} />

      {panel !== "correct" && (
        <>
          <section className="card p-4 grid gap-3 grid-cols-2" data-section="header">
            <h2 className="text-sm font-bold text-gray-900 col-span-2">Shipment</h2>
            <Field label="Date shipped"><ReadValue value={formatDay(text(r.dateShipped))} /></Field>
            <Field label="Freight carrier"><ReadValue value={text(r.carrierName)} /></Field>
            <Field label="Customer name"><ReadValue value={text(r.customerName)} /></Field>
            <Field label="Customer invoice #"><ReadValue value={text(r.invoiceNumber)} /></Field>
            <Field label="Customer PO #"><ReadValue value={text(r.customerPo)} /></Field>
            <Field label="Employee name"><ReadValue value={text(r.employeeName)} /></Field>
          </section>
          <CheckList title="Vehicle inspection" name="vehicle" items={VEHICLE_CHECKS} record={r} />
          <section className="card p-4 grid gap-3 grid-cols-2" data-section="transport">
            <h2 className="text-sm font-bold text-gray-900 col-span-2">Transport type</h2>
            <Field label="Transport type"><ReadValue value={TRANSPORT_TYPES[text(r.transportType)] ?? text(r.transportType)} /></Field>
            <Field label="Temperature">
              <ReadValue value={r.temperatureLimitF === null || r.temperatureLimitF === undefined ? "No reading (Room Temperature)" : `${formatTemperature(r.temperatureF)} · limit ${formatTemperature(r.temperatureLimitF)}`} />
              {r.temperatureOutOfRange === true && <span className="flex items-center gap-1 text-xs font-semibold text-red-700 mt-1" data-warning="temperature"><AlertTriangle className="w-3 h-3" /> Out of range</span>}
            </Field>
          </section>
          <CheckList title="Attached documentation" name="documents" items={DOCUMENT_CHECKS} record={r} />
          <section className="card p-4 grid gap-3" data-section="po">
            <h2 className="text-sm font-bold text-gray-900">PO shipment status</h2>
            <Field label="PO shipment status"><ReadValue value={PO_STATUSES[text(r.poStatus)] ?? text(r.poStatus)} /></Field>
            <Field label="Notes"><ReadValue value={text(r.notes)} /></Field>
            {text(r.explanation) && <Field label="Explanation (boxes not ticked or temperature out of range)"><ReadValue value={text(r.explanation)} /></Field>}
          </section>
        </>
      )}

      {status === "submitted" && (p.can.correct || p.can.void) && (
        <section className="card p-4 space-y-3" data-section="admin">
          <h2 className="text-sm font-bold text-gray-900">Admin</h2>
          <div className="flex flex-wrap gap-2">
            {p.can.correct && <button type="button" data-action="correct" className="btn-secondary text-sm min-h-[44px]" onClick={() => { setPanel(panel === "correct" ? null : "correct"); setDraft(formValues(r)); setReason(""); }}>{panel === "correct" ? "Cancel the correction" : "Correct this shipment"}</button>}
            {p.can.void && <button type="button" data-action="void" className="text-sm min-h-[44px] px-3 rounded-lg border border-red-200 text-red-700 font-medium hover:bg-red-50" onClick={() => { setPanel(panel === "void" ? null : "void"); setReason(""); }}>Void this shipment</button>}
          </div>
          {panel === "void" && p.can.void && (
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2" data-panel="void">
              <p className="text-sm text-gray-700">A void shipment is kept and stays visible, marked VOID. This cannot be undone.</p>
              <Field label="Reason (required, kept in the change log)"><textarea rows={2} className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <button type="button" disabled={p.busy || reason.trim().length < 3} className="btn-primary text-sm min-h-[44px] disabled:opacity-50" onClick={() => p.onVoid(reason.trim())}>Void</button>
            </div>
          )}
        </section>
      )}

      {panel === "correct" && p.can.correct && status === "submitted" && (
        <div className="space-y-4" data-panel="correct">
          <p className="text-sm text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">You are correcting a submitted shipment. Each change is kept in the change log with the old value, the new value and your reason.</p>
          <ShipmentFields values={draft} onChange={(patch) => setDraft((v) => ({ ...v, ...patch }))} carriers={p.carriers} customers={p.customers} today={p.today} />
          {missing.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-sm text-amber-900" data-missing={missing.length}>
              <ul className="list-disc pl-6 space-y-0.5">{missing.map((m) => <li key={m.field + m.message}>{m.message}</li>)}</ul>
            </div>
          )}
          <section className="card p-4 space-y-2">
            <Field label="Reason for the correction (required)"><textarea rows={2} className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} data-field="reason" /></Field>
            <button type="button" disabled={p.busy || changed === 0 || missing.length > 0 || reason.trim().length < 3} data-action="save-correction" className="btn-primary text-base md:text-sm min-h-[44px] disabled:opacity-50" onClick={() => p.onCorrect(draft, reason.trim())}>
              {p.busy ? "Saving…" : changed === 0 ? "Nothing changed yet" : "Save correction"}
            </button>
          </section>
        </div>
      )}

      {p.attachments && (
        <ShipmentAttachments
          recordId={text(r.id)} attachments={p.attachments} canAdd={!!p.canChangeFiles} busy={p.fileBusy} onUpload={p.onUpload ?? nothing} onRemove={p.onRemoveAttachment ?? nothing}
          lockedNote={status === "void" ? "This shipment is void: files can no longer be added or removed." : "This shipment is submitted and locked: only an admin can add or remove files."}
        />
      )}

      <ChangeLog events={p.events} />
    </div>
  );
}

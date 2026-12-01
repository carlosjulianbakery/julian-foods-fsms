"use client";

import { useId, useState } from "react";
import { AlertTriangle, CheckCheck } from "lucide-react";
import { DateInput } from "@/components/DateInput";
import { Field, INPUT } from "@/components/work-orders/WorkOrderParts";
import { formatDay } from "@/lib/quality";
import { DOCUMENT_CHECKS, OTHER_CARRIER, PO_STATUSES, TEMPERATURE_HINTS, TRANSPORT_TYPES, VEHICLE_CHECKS, derive, parseTemperature, type FormValues } from "@/lib/shipping";

const text = (v: unknown) => (typeof v === "string" ? v : "");
const CHOICE = "min-h-[44px] px-3 rounded-lg border text-base md:text-sm font-semibold text-left";
const chosen = (on: boolean) => (on ? "bg-indigo-600 text-white border-indigo-600" : "border-gray-300 text-gray-700 bg-white");

export interface ShipmentFieldsProps {
  values: FormValues;
  onChange: (patch: FormValues) => void;
  /** The carriers in use. */
  carriers: { id: string; name: string }[];
  /** Customer names of earlier shipments, to suggest. */
  customers: string[];
  /** Today in Pacific time, YYYY-MM-DD. */
  today: string;
}

/** A group of boxes with its "Mark all OK" button. Each box is a full-width row, easy to tap. */
function Checks({ title, name, items, values, onChange }: { title: string; name: string; items: readonly { field: string; label: string }[]; values: FormValues; onChange: (patch: FormValues) => void }) {
  const all = items.every((i) => values[i.field] === true);
  return (
    <section className="card p-4 space-y-2" data-section={name}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-gray-900 flex-1">{title} <span className="font-normal text-gray-500">(mark all that apply)</span></h2>
        <button type="button" data-mark-all={name} disabled={all} onClick={() => onChange(Object.fromEntries(items.map((i) => [i.field, true])))}
          className="btn-secondary inline-flex items-center gap-1 text-sm min-h-[44px] disabled:opacity-50">
          <CheckCheck className="w-4 h-4" /> Mark all OK
        </button>
      </div>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.field}>
            <label className={`flex items-start gap-3 rounded-lg border px-3 py-2 min-h-[44px] cursor-pointer ${values[i.field] === true ? "border-emerald-300 bg-emerald-50" : "border-gray-200 bg-white"}`}>
              <input type="checkbox" className="w-6 h-6 mt-0.5 shrink-0" checked={values[i.field] === true} onChange={(e) => onChange({ [i.field]: e.target.checked })} data-check={i.field} />
              <span className="text-sm text-gray-900">{i.label}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every field of the shipping form. Used while a shipment is a draft, and by an admin correcting a submitted one. */
export function ShipmentFields({ values, onChange, carriers, customers, today }: ShipmentFieldsProps) {
  const listId = useId();
  const carrierId = text(values.carrierId);
  const [other, setOther] = useState(!carrierId && !!text(values.carrierName));
  const inList = carriers.some((c) => c.id === carrierId);
  const d = derive(values);
  const temperature = parseTemperature(values.temperatureF);
  const transport = text(values.transportType);
  const future = !!text(values.dateShipped) && text(values.dateShipped) > today;

  return (
    <div className="space-y-4" data-fields="shipment">
      <section className="card p-4 grid gap-3 md:grid-cols-2" data-section="header">
        <h2 className="text-sm font-bold text-gray-900 md:col-span-2">Shipment</h2>
        <Field label="Date shipped" hint={future ? undefined : "Today or earlier."}>
          <DateInput className={INPUT} value={text(values.dateShipped)} onChange={(v) => onChange({ dateShipped: v || null })} />
          {future && <span className="block text-xs text-red-700 mt-1" data-problem-inline="dateShipped">The date shipped cannot be in the future (today is {formatDay(today)}).</span>}
        </Field>
        <Field label="Freight carrier">
          <select className={INPUT} data-field="carrierId" value={carrierId || (other ? OTHER_CARRIER : "")}
            onChange={(e) => {
              const v = e.target.value;
              setOther(v === OTHER_CARRIER);
              onChange(v && v !== OTHER_CARRIER ? { carrierId: v, carrierName: carriers.find((c) => c.id === v)?.name ?? "" } : { carrierId: null, carrierName: "" });
            }}>
            <option value="">Choose…</option>
            {carrierId && !inList && <option value={carrierId}>{text(values.carrierName)} (no longer in the list)</option>}
            {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value={OTHER_CARRIER}>Other (type the name)</option>
          </select>
          {other && !carrierId && <input type="text" className={`${INPUT} mt-2`} placeholder="Name of the carrier" maxLength={200} value={text(values.carrierName)} onChange={(e) => onChange({ carrierId: null, carrierName: e.target.value })} data-field="carrierName" />}
        </Field>
        <Field label="Customer name">
          <input type="text" className={INPUT} list={listId} maxLength={200} autoComplete="off" value={text(values.customerName)} onChange={(e) => onChange({ customerName: e.target.value })} data-field="customerName" />
          <datalist id={listId} data-suggestions>{customers.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Customer invoice #">
          <input type="text" className={INPUT} maxLength={100} autoComplete="off" value={text(values.invoiceNumber)} onChange={(e) => onChange({ invoiceNumber: e.target.value })} data-field="invoiceNumber" />
        </Field>
        <Field label="Customer PO # (optional)">
          <input type="text" className={INPUT} maxLength={100} autoComplete="off" value={text(values.customerPo)} onChange={(e) => onChange({ customerPo: e.target.value })} data-field="customerPo" />
        </Field>
        <Field label="Employee name">
          <input type="text" className={INPUT} maxLength={200} value={text(values.employeeName)} onChange={(e) => onChange({ employeeName: e.target.value })} data-field="employeeName" />
        </Field>
      </section>

      <Checks title="Vehicle inspection" name="vehicle" items={VEHICLE_CHECKS} values={values} onChange={onChange} />

      <section className="card p-4 space-y-3" data-section="transport">
        <h2 className="text-sm font-bold text-gray-900">Transport type</h2>
        <div className="grid gap-2 md:grid-cols-3" data-field="transportType">
          {Object.entries(TRANSPORT_TYPES).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={transport === value} data-transport={value} className={`${CHOICE} ${chosen(transport === value)}`}
              // Room Temperature takes no reading: choosing it clears one typed before
              onClick={() => onChange(value === "room_temperature" ? { transportType: value, temperatureF: "" } : { transportType: value })}>
              {label}
            </button>
          ))}
        </div>
        {d.temperatureLimitF !== null && (
          <div className="space-y-1" data-temperature>
            <span className="block text-xs font-medium text-gray-500">Temperature (°F)</span>
            <div className="flex gap-2 max-w-xs">
              <input type="text" inputMode="decimal" className={INPUT} placeholder="for example 38" value={text(values.temperatureF)} onChange={(e) => onChange({ temperatureF: e.target.value })} data-field="temperatureF" />
              {/* Phone number pads have no minus key */}
              <button type="button" className="btn-secondary min-h-[44px] px-3 text-base font-semibold" title="Below zero / above zero" data-action="flip-sign"
                onClick={() => { const t = text(values.temperatureF).trim(); if (t) onChange({ temperatureF: t.startsWith("-") ? t.slice(1) : `-${t.replace(/^\+/, "")}` }); }}>+/−</button>
              <span className="self-center text-sm text-gray-600">°F</span>
            </div>
            <p className="text-[11px] text-gray-500" data-limit={d.temperatureLimitF}>{TEMPERATURE_HINTS[transport]}</p>
            {temperature.problem && <p className="text-xs text-red-700" data-problem-inline="temperatureF">{temperature.problem}</p>}
            {d.temperatureOutOfRange && (
              <p className="flex items-start gap-2 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2" data-warning="temperature">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {d.temperatureF}°F is above the limit of {d.temperatureLimitF}°F. This is a warning: the shipment can still be submitted, with an explanation below.
              </p>
            )}
          </div>
        )}
        {transport === "room_temperature" && <p className="text-xs text-gray-500" data-no-reading>No temperature reading is taken for Room Temperature.</p>}
      </section>

      <Checks title="Attached documentation" name="documents" items={DOCUMENT_CHECKS} values={values} onChange={onChange} />

      <section className="card p-4 space-y-3" data-section="po">
        <h2 className="text-sm font-bold text-gray-900">PO shipment status <span className="font-normal text-gray-500">(check one)</span></h2>
        <div className="grid gap-2 md:grid-cols-2" data-field="poStatus">
          {Object.entries(PO_STATUSES).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={values.poStatus === value} data-po={value} className={`${CHOICE} ${chosen(values.poStatus === value)}`} onClick={() => onChange({ poStatus: value })}>{label}</button>
          ))}
        </div>
        <Field label={values.poStatus === "partial" ? "Notes (required for a partial PO: what was shipped and what is still to come)" : "Notes"} wide>
          <textarea rows={3} className={INPUT} maxLength={5000} value={text(values.notes)} onChange={(e) => onChange({ notes: e.target.value })} data-field="notes" />
        </Field>
        {d.explanationRequired && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2" data-explanation>
            <p className="text-sm text-amber-900">
              {[d.uncheckedCount > 0 ? `${d.uncheckedCount} ${d.uncheckedCount === 1 ? "box is" : "boxes are"} not ticked` : "", d.temperatureOutOfRange ? "the temperature is above its limit" : ""].filter(Boolean).join(" and ")}.
              {" "}The shipment can still be submitted, but it needs a written explanation.
            </p>
            <Field label="Explanation (required)" wide>
              <textarea rows={3} className={INPUT} maxLength={5000} value={text(values.explanation)} onChange={(e) => onChange({ explanation: e.target.value })} data-field="explanation" />
            </Field>
          </div>
        )}
      </section>
    </div>
  );
}

"use client";

import { useState } from "react";
import { INPUT, Problems } from "@/components/work-orders/WorkOrderParts";
import type { ShipProblem } from "@/lib/shipping";

export interface CarrierItem { id: string; name: string; retiredAt: string | null }
export interface CarrierEditorProps {
  items: CarrierItem[];
  busy?: boolean;
  error?: string;
  problems?: ShipProblem[];
  onAdd: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onRetire: (id: string, retired: boolean) => void;
  initialShowRetired?: boolean;
}

/** The list of freight carriers. Carriers are added, renamed and retired; never deleted. */
export function CarrierEditor(p: CarrierEditorProps) {
  const [adding, setAdding] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [showRetired, setShowRetired] = useState(!!p.initialShowRetired);
  const shown = p.items.filter((i) => showRetired || !i.retiredAt);
  return (
    <div className="space-y-4" data-carrier-editor>
      <Problems error={p.error} problems={p.problems} />
      <label className="inline-flex items-center gap-2 text-sm text-gray-700 min-h-[44px]">
        <input type="checkbox" className="w-5 h-5" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired carriers
      </label>
      <section className="card p-4 space-y-3">
        <h2 className="text-sm font-bold text-gray-900">Carriers <span className="font-normal text-gray-500">({p.items.filter((i) => !i.retiredAt).length} in use)</span></h2>
        {shown.length === 0 && <p className="text-sm text-gray-500" data-empty>{p.items.length === 0 ? "The list is empty. Until it is filled in, people choose Other and type the carrier's name on the shipment." : "No carriers in use."}</p>}
        <ul className="divide-y divide-gray-100">
          {shown.map((item) => (
            <li key={item.id} className="py-2 flex flex-wrap items-center gap-2" data-item={item.name} data-retired={item.retiredAt ? "true" : undefined}>
              {renaming?.id === item.id ? (
                <>
                  <input type="text" className={`${INPUT} flex-1`} value={renaming.name} onChange={(e) => setRenaming({ id: item.id, name: e.target.value })} />
                  <button type="button" disabled={p.busy || !renaming.name.trim()} className="btn-primary text-sm min-h-[44px] disabled:opacity-50" onClick={() => { p.onRename(item.id, renaming.name.trim()); setRenaming(null); }}>Save</button>
                  <button type="button" className="btn-secondary text-sm min-h-[44px]" onClick={() => setRenaming(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <span className={`flex-1 text-sm ${item.retiredAt ? "text-gray-400 line-through" : "text-gray-900"}`}>{item.name}{item.retiredAt ? " (retired)" : ""}</span>
                  {!item.retiredAt && <button type="button" disabled={p.busy} className="btn-secondary text-sm min-h-[44px]" onClick={() => setRenaming({ id: item.id, name: item.name })}>Rename</button>}
                  <button type="button" disabled={p.busy} className="btn-secondary text-sm min-h-[44px]" onClick={() => p.onRetire(item.id, !item.retiredAt)}>{item.retiredAt ? "Bring back" : "Retire"}</button>
                </>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-col md:flex-row gap-2" data-add>
          <input type="text" className={`${INPUT} flex-1`} placeholder="Name of the carrier" value={adding} onChange={(e) => setAdding(e.target.value)} />
          <button type="button" disabled={p.busy || !adding.trim()} className="btn-primary text-base md:text-sm min-h-[44px] disabled:opacity-50" onClick={() => { p.onAdd(adding.trim()); setAdding(""); }}>Add</button>
        </div>
      </section>
    </div>
  );
}

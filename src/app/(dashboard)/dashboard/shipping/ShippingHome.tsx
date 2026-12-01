"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Plus, Truck } from "lucide-react";
import { ShipmentsList, type ShipmentsListData } from "@/components/shipping/ShipmentsList";
import { shipFiltersQuery, type ShipFilters } from "@/lib/shipping";

const BASE = "/dashboard/shipping";
type Loaded = ShipmentsListData & { viewer: { id: string; name: string; canEditCarriers: boolean } };

/** The shipping log. The filters are sent to the server, which does the filtering and returns a page. */
export function ShippingHome() {
  const router = useRouter();
  const [data, setData] = useState<Loaded | null>(null);
  const [carriers, setCarriers] = useState<string[]>([]);
  const [filters, setFilters] = useState<ShipFilters>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);

  const load = useCallback(async (f: ShipFilters) => {
    const mine = ++latest.current;
    setError("");
    try {
      const query = shipFiltersQuery(f);
      const res = await fetch(`/api/shipping${query ? `?${query}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not load the shipments.");
      const out = (await res.json()) as Loaded;
      // An answer to an older question (typing fast in the search box) is dropped
      if (mine === latest.current) setData(out);
    } catch (e) { if (mine === latest.current) setError(e instanceof Error ? e.message : "Could not load the shipments."); }
  }, []);

  // Ask again shortly after the filters change
  useEffect(() => { const t = setTimeout(() => void load(filters), 250); return () => clearTimeout(t); }, [filters, load]);
  useEffect(() => {
    fetch("/api/shipping/options", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((o: { carriers?: { name: string }[] } | null) => setCarriers((o?.carriers ?? []).map((c) => c.name))).catch(() => {});
  }, []);

  /** "New shipment": the server creates the draft (or reopens this person's untouched one) and the form opens on it. */
  async function newShipment() {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/shipping", { method: "POST" });
      const out = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !out.id) throw new Error(out.error ?? "Could not start a shipment.");
      router.push(`${BASE}/${out.id}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not start a shipment."); setBusy(false); }
  }

  async function discard(id: string) {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/shipping/${id}`, { method: "DELETE" });
      const out = (await res.json().catch(() => ({}))) as { error?: string; filesRemaining?: string[] };
      if (!res.ok) setError(out.error ?? "Could not discard the draft.");
      else if (out.filesRemaining?.length) setError(`The draft was discarded, but ${out.filesRemaining.length === 1 ? "one stored file" : `${out.filesRemaining.length} stored files`} could not be deleted: ${out.filesRemaining.join(", ")}. Tell an admin.`);
      await load(filters);
      router.refresh();
    } catch { setError("Could not discard the draft. Check your connection."); }
    finally { setBusy(false); }
  }

  return (
    <div className="max-w-4xl space-y-4">
      <div className="page-header">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-sky-600 rounded-md flex items-center justify-center shrink-0"><Truck className="w-5 h-5 text-white" /></div>
          <div>
            <h1 className="page-title leading-tight">Shipping</h1>
            <p className="page-subtitle">One record per shipment: vehicle inspection, transport temperature and the documents that went with it.</p>
          </div>
        </div>
      </div>
      <button type="button" onClick={() => void newShipment()} disabled={busy} data-new-shipment className="btn-primary w-full md:w-auto inline-flex items-center justify-center gap-2 text-base min-h-[48px] px-5 disabled:opacity-50">
        <Plus className="w-5 h-5" /> New shipment
      </button>
      {data?.viewer.canEditCarriers && <Link href={`${BASE}/carriers`} className="btn-secondary inline-flex items-center justify-center text-sm min-h-[44px] md:ml-2 w-full md:w-auto" data-carriers-link>Carrier list</Link>}
      {error && <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700"><AlertCircle className="w-4 h-4 shrink-0" /> {error}</div>}
      {!data && !error ? <div className="card p-6 text-center text-sm text-gray-500">Loading…</div>
        : data && <ShipmentsList data={data} filters={filters} onFilters={(patch) => setFilters((f) => ({ ...f, ...patch }))} carriers={carriers} busy={busy} onOpen={(id) => router.push(`${BASE}/${id}`)} onDiscard={(id) => void discard(id)} />}
    </div>
  );
}

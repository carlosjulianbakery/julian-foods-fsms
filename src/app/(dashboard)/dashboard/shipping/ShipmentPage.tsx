"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ChevronLeft } from "lucide-react";
import { ShipmentForm } from "@/components/shipping/ShipmentForm";
import { ShipmentRecord } from "@/components/shipping/ShipmentRecord";
import type { ShipEventRow } from "@/components/shipping/ShippingParts";
import { fieldsPayload, formValues, type DuplicateRow, type FormValues, type ShipProblem } from "@/lib/shipping";

interface Loaded {
  record: Record<string, unknown>; events: ShipEventRow[]; duplicates: DuplicateRow[];
  can: { edit: boolean; submit: boolean; discard: boolean; correct: boolean; void: boolean }; viewer: { id: string; name: string }; today: string;
}
interface Options { carriers: { id: string; name: string }[]; customers: string[] }
const BASE = "/dashboard/shipping";
const text = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * One shipment. While it is a draft the form saves itself shortly after every change; a save that arrives
 * after someone else's is refused by the server and the page takes the server's version. After submit the
 * record is shown read-only, with the admin's correct and void actions.
 */
export function ShipmentPage({ id }: { id: string }) {
  const router = useRouter();
  const api = `/api/shipping/${id}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [options, setOptions] = useState<Options>({ carriers: [], customers: [] });
  const [values, setValues] = useState<FormValues>({});
  const [duplicates, setDuplicates] = useState<DuplicateRow[]>([]);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saveText, setSaveText] = useState("");
  const [loadError, setLoadError] = useState("");
  const [failure, setFailure] = useState<{ error?: string; problems?: ShipProblem[] }>({});

  const updatedAt = useRef<string | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const latest = useRef(values);
  latest.current = values;
  const checkedInvoice = useRef("");

  const apply = useCallback((out: Loaded) => {
    setData(out); setValues(formValues(out.record)); setDuplicates(out.duplicates);
    updatedAt.current = text(out.record.updatedAt); checkedInvoice.current = text(out.record.invoiceNumber).trim();
    setVersion((v) => v + 1);
  }, []);

  const load = useCallback(async () => {
    try {
      const [r, o] = await Promise.all([fetch(api, { cache: "no-store" }), fetch("/api/shipping/options", { cache: "no-store" })]);
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Could not load this shipment.");
      apply(await r.json());
      if (o.ok) setOptions(await o.json());
    } catch (e) { setLoadError(e instanceof Error ? e.message : "Could not load this shipment."); }
  }, [api, apply]);
  useEffect(() => { void load(); }, [load]);

  /** Asks again which other shipments carry this invoice number, when the saved number has changed. */
  const checkDuplicates = useCallback(async (invoice: string) => {
    if (invoice === checkedInvoice.current) return;
    checkedInvoice.current = invoice;
    if (!invoice) { setDuplicates([]); return; }
    try {
      const res = await fetch(`/api/shipping/duplicates?invoice=${encodeURIComponent(invoice)}&except=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (res.ok) setDuplicates(((await res.json()) as { duplicates: DuplicateRow[] }).duplicates);
    } catch { /* the warning is only a help; the next save asks again */ }
  }, [id]);

  /** One save at a time: a change made while a save is on its way is sent right after it, from the version that save produced. */
  const save = useCallback((): Promise<void> => {
    if (saving.current) { again.current = true; return saving.current; }
    const run = async () => {
      do {
        again.current = false;
        setSaveText("Saving…");
        try {
          const sent = latest.current;
          const res = await fetch(api, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fieldsPayload(sent), expectedUpdatedAt: updatedAt.current }) });
          const out = (await res.json().catch(() => ({}))) as { updatedAt?: string; code?: string; record?: Record<string, unknown>; error?: string; problems?: ShipProblem[] };
          if (res.status === 409 && out.code === "conflict" && out.record) {
            // Someone else saved meanwhile: take the server's copy
            setValues(formValues(out.record)); updatedAt.current = text(out.record.updatedAt); again.current = false;
            setSaveText("Reloaded: someone else saved this shipment. Check it and carry on.");
            return;
          }
          if (res.status === 409 && out.code === "locked") { again.current = false; await load(); return; }
          if (!res.ok || !out.updatedAt) { setSaveText(out.problems?.[0]?.message ?? out.error ?? "Save failed"); return; }
          updatedAt.current = out.updatedAt;
          setSaveText("Saved");
          void checkDuplicates(text(sent.invoiceNumber).trim());
        } catch { setSaveText("Save failed. It will be tried again on the next change."); }
      } while (again.current);
    };
    saving.current = run().finally(() => { saving.current = null; });
    return saving.current;
  }, [api, load, checkDuplicates]);

  // Leaving the page within the autosave delay must not lose the last edit: it is sent on the way out
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => { if (pending.current) { clearTimeout(pending.current); pending.current = null; void saveRef.current(); } }, []);

  function change(patch: FormValues) {
    setValues((v) => ({ ...v, ...patch }));
    setFailure({});
    if (pending.current) clearTimeout(pending.current);
    // Autosave shortly after every edit
    pending.current = setTimeout(() => { pending.current = null; void save(); }, 600);
  }

  async function submit() {
    if (pending.current) { clearTimeout(pending.current); pending.current = null; }
    setBusy(true); setFailure({});
    try {
      if (saving.current) await saving.current;
      const res = await fetch(`${api}/submit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fieldsPayload(latest.current), expectedUpdatedAt: updatedAt.current }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string; problems?: ShipProblem[] };
      if (!res.ok) setFailure({ error: out.error ?? "Could not submit.", problems: out.problems });
      if (res.ok || res.status === 409) { await load(); router.refresh(); }
    } catch { setFailure({ error: "Could not submit. Check your connection." }); }
    finally { setBusy(false); }
  }

  async function discard() {
    if (pending.current) { clearTimeout(pending.current); pending.current = null; }
    setBusy(true); setFailure({});
    try {
      if (saving.current) await saving.current;
      const res = await fetch(api, { method: "DELETE" });
      if (!res.ok) { setFailure({ error: ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not discard the draft." }); return; }
      router.push(BASE); router.refresh();
    } catch { setFailure({ error: "Could not discard the draft. Check your connection." }); }
    finally { setBusy(false); }
  }

  /** The admin's correct and void: sent with the version shown; afterwards the record is loaded again, so what is shown is what is stored. */
  async function send(url: string, body: Record<string, unknown>) {
    setBusy(true); setFailure({});
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedUpdatedAt: updatedAt.current }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string; problems?: ShipProblem[] };
      if (!res.ok) { setFailure({ error: out.error ?? "Could not save.", problems: out.problems }); if (res.status === 409 && (out as { code?: string }).code !== "no_change") await load(); return; }
      await load();
      router.refresh();
    } catch { setFailure({ error: "Could not save. Check your connection." }); }
    finally { setBusy(false); }
  }

  const back = (
    <button type="button" onClick={() => router.push(BASE)} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 min-h-[44px]">
      <ChevronLeft className="w-4 h-4" /> All shipments
    </button>
  );
  if (loadError) return <div className="max-w-3xl space-y-3">{back}<div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700"><AlertCircle className="w-4 h-4 shrink-0" /> {loadError}</div></div>;
  if (!data) return <div className="max-w-3xl space-y-3">{back}<div className="card p-6 text-center text-sm text-gray-500">Loading…</div></div>;
  const draft = data.record.status === "draft" && data.can.edit;
  return (
    <div className="max-w-3xl space-y-3">
      {back}
      {draft ? (
        <ShipmentForm
          values={values} onChange={change} carriers={options.carriers} customers={options.customers} today={data.today} createdByName={text(data.record.createdByName)} createdAt={text(data.record.createdAt)}
          duplicates={duplicates} saveText={saveText} busy={busy} error={failure.error} problems={failure.problems} canDiscard={data.can.discard} onSubmit={() => void submit()} onDiscard={() => void discard()}
        />
      ) : (
        <ShipmentRecord
          key={version} record={data.record} events={data.events} duplicates={data.duplicates} can={data.can} carriers={options.carriers} customers={options.customers} today={data.today}
          busy={busy} error={failure.error} problems={failure.problems}
          onCorrect={(v, reason) => void send(`${api}/correct`, { ...fieldsPayload(v), reason })}
          onVoid={(reason) => void send(`${api}/void`, { reason })}
        />
      )}
    </div>
  );
}

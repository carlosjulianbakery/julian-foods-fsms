"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ChevronLeft } from "lucide-react";
import { WorkOrderRecord, type DuplicateRow } from "@/components/work-orders/WorkOrderRecord";
import type { WorkOrderEventRow } from "@/components/work-orders/WorkOrderParts";
import { ATTACHMENT_TYPES } from "@/lib/quality";
import { woAttachmentFolder, type RequestEditState, type WoProblem, type WorkOrderAttachmentRow } from "@/lib/work-orders";

type Values = Record<string, string | boolean | null>;
interface Loaded {
  record: Values; events: WorkOrderEventRow[]; names: Record<string, string>; task: { id: string; status: string; dueDate: string } | null; assigneeActive: boolean;
  can: { work: boolean; reassign: boolean; cancel: boolean; addProblemFile: boolean; addRepairFile: boolean }; viewer: { id: string; name: string }; today: string;
  attachments: WorkOrderAttachmentRow[];
  requestEdit?: RequestEditState;
}
/** Some phones give HEIC photos no type: fall back to the file's extension. */
const mimeOf = (file: File) => file.type || ({ heic: "image/heic", heif: "image/heif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" } as Record<string, string>)[file.name.split(".").pop()?.toLowerCase() ?? ""] || "";
const BASE = "/dashboard/work-orders";

/** Loads one work order and sends every change through its route. After each write the record is reloaded, so what is shown is what is stored. */
export function WorkOrderPage({ id }: { id: string }) {
  const router = useRouter();
  const api = `/api/work-orders/${id}`;
  const [data, setData] = useState<Loaded | null>(null);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const [equipment, setEquipment] = useState<{ id: string; facility: string; name: string }[]>([]);
  const [editDuplicates, setEditDuplicates] = useState<DuplicateRow[]>([]);
  // What is typed in Step 2 and not saved yet. It survives every reload of the record, so it is never discarded.
  const unsavedStep2 = useRef<Values | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [failure, setFailure] = useState<{ error?: string; problems?: WoProblem[] }>({});

  const load = useCallback(async () => {
    try {
      const [r, o] = await Promise.all([fetch(api, { cache: "no-store" }), fetch("/api/work-orders/options", { cache: "no-store" })]);
      if (!r.ok || !o.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Could not load this work order.");
      const options = (await o.json()) as { users: { id: string; name: string }[]; equipment?: { id: string; facility: string; name: string }[] };
      setData(await r.json()); setUsers(options.users); setEquipment(options.equipment ?? []); setVersion((v) => v + 1);
    } catch (e) { setLoadError(e instanceof Error ? e.message : "Could not load this work order."); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  /** Uploads straight from the browser to private storage with a short-lived token, then records the file on this work order. */
  async function uploadFile(file: File, kind: "problem" | "repair", description: string) {
    setBusy(true); setFailure({});
    try {
      const mimeType = mimeOf(file);
      if (!(mimeType in ATTACHMENT_TYPES)) throw new Error("That file type is not allowed. Use JPEG, PNG, WebP, HEIC or PDF.");
      const details = { kind, fileName: file.name, fileSize: file.size, mimeType };
      const { upload } = await import("@vercel/blob/client");
      const blob = await upload(`${woAttachmentFolder(id)}${kind}/${file.name.replace(/[^\w.\- ]+/g, "_")}`, file, {
        access: "private", contentType: mimeType, handleUploadUrl: `${api}/attachments/upload-token`, clientPayload: JSON.stringify(details),
      });
      const res = await fetch(`${api}/attachments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...details, fileUrl: blob.url, description }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not attach the file.");
      await load();
      router.refresh();
    } catch (e) { setFailure({ error: e instanceof Error ? e.message : "Could not attach the file." }); }
    finally { setBusy(false); }
  }

  const [pdfBusy, setPdfBusy] = useState(false);
  /** Asks the server for the work order's PDF layout and turns it into the file with the 624 exporter. */
  async function downloadPdf() {
    setPdfBusy(true); setFailure({});
    try {
      const res = await fetch(`${api}/pdf`, { cache: "no-store" });
      const out = (await res.json().catch(() => ({}))) as { html?: string; filename?: string; error?: string };
      if (!res.ok || !out.html || !out.filename) throw new Error(out.error ?? "Could not prepare the PDF.");
      const { exportFormPdf } = await import("@/components/forms624/pdfExport624");
      await exportFormPdf(out.html, out.filename);
    } catch (e) { setFailure({ error: e instanceof Error ? e.message : "Could not prepare the PDF." }); }
    finally { setPdfBusy(false); }
  }

  /** `savesStep2`: this call stores what is typed in Step 2, so once it succeeds nothing is unsaved any more. */
  async function send(url: string, method: "PATCH" | "POST" | "DELETE", body: Record<string, unknown>, savesStep2 = false) {
    setBusy(true); setFailure({});
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedUpdatedAt: data?.record.updatedAt }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string; problems?: WoProblem[] };
      // On a refusal the record is reloaded if it was stale; what was typed in Step 2 is kept either way (unsavedStep2)
      if (!res.ok) { setFailure({ error: out.error ?? "Could not save.", problems: out.problems }); if (res.status === 409) await load(); return; }
      if (savesStep2) unsavedStep2.current = null;
      // The task changed with the work order: let the dashboard and the sidebar badge catch up
      window.dispatchEvent(new CustomEvent("task-action"));
      await load();
      router.refresh();
    } catch { setFailure({ error: "Could not save. Check your connection." }); }
    finally { setBusy(false); }
  }

  /** Saves an edit of the request. It carries the request's own version, so a Step 2 save in between never makes it stale. */
  async function editRequest(changed: Record<string, string>, reason: string) {
    setBusy(true); setFailure({});
    try {
      const res = await fetch(`${api}/request`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...changed, ...(reason ? { reason } : {}), expectedRequestUpdatedAt: data?.requestEdit?.version }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string; problems?: WoProblem[]; code?: string };
      if (!res.ok) { setFailure({ error: out.error ?? "Could not save.", problems: out.problems }); if (res.status === 409 && out.code !== "no_change") await load(); return; }
      // The task's label or due date may have changed with it
      window.dispatchEvent(new CustomEvent("task-action"));
      setEditDuplicates([]);
      await load();
      router.refresh();
    } catch { setFailure({ error: "Could not save. Check your connection." }); }
    finally { setBusy(false); }
  }

  /** Other open work orders for the equipment being chosen in the edit, this one left out. Only a warning. */
  async function lookUpDuplicates(equipmentId: string, equipmentName: string) {
    if (!equipmentId && !equipmentName.trim()) { setEditDuplicates([]); return; }
    try {
      const res = await fetch(`${api}/request?equipmentId=${encodeURIComponent(equipmentId)}&equipmentName=${encodeURIComponent(equipmentName)}`, { cache: "no-store" });
      if (res.ok) setEditDuplicates(((await res.json()) as { duplicates: DuplicateRow[] }).duplicates);
    } catch { /* the warning is only a help */ }
  }

  const back = (
    <button type="button" onClick={() => router.push(BASE)} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 min-h-[44px]">
      <ChevronLeft className="w-4 h-4" /> All work orders
    </button>
  );
  if (loadError) return <div className="max-w-3xl space-y-3">{back}<div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700"><AlertCircle className="w-4 h-4 shrink-0" /> {loadError}</div></div>;
  if (!data) return <div className="max-w-3xl space-y-3">{back}<div className="card p-6 text-center text-sm text-gray-500">Loading…</div></div>;
  return (
    <div className="max-w-3xl space-y-3">
      {back}
      <WorkOrderRecord
        key={version} record={data.record} events={data.events} names={data.names} users={users} viewer={data.viewer} can={data.can} assigneeActive={data.assigneeActive} task={data.task}
        today={data.today} busy={busy} error={failure.error} problems={failure.problems}
        onStart={() => void send(`${api}/start`, "POST", {})}
        onSaveDraft={(changed) => void send(api, "PATCH", changed, true)}
        onComplete={(values) => void send(`${api}/complete`, "POST", values, true)}
        onReassign={(assigneeId) => void send(`${api}/assign`, "POST", { assigneeId })}
        onCancel={(reason) => void send(`${api}/cancel`, "POST", { reason })}
        attachments={data.attachments ?? []}
        onUpload={(file, kind, description) => void uploadFile(file, kind, description)}
        onRemoveAttachment={(attachmentId) => void send(`${api}/attachments/${attachmentId}`, "DELETE", {})}
        onDownloadPdf={() => void downloadPdf()} pdfBusy={pdfBusy}
        requestEdit={data.requestEdit} equipment={equipment.filter((e) => e.facility === data.record.facility)} editDuplicates={editDuplicates}
        onEditEquipmentChange={(equipmentId, equipmentName) => void lookUpDuplicates(equipmentId, equipmentName)}
        onEditRequest={(changed, reason) => void editRequest(changed, reason)}
        initialStep2={unsavedStep2.current} onStep2Change={(unsaved) => { unsavedStep2.current = unsaved; }}
      />
    </div>
  );
}

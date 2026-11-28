"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ChevronLeft } from "lucide-react";
import { WorkOrderRecord } from "@/components/work-orders/WorkOrderRecord";
import type { WorkOrderEventRow } from "@/components/work-orders/WorkOrderParts";
import { ATTACHMENT_TYPES } from "@/lib/quality";
import { woAttachmentFolder, type WoProblem, type WorkOrderAttachmentRow } from "@/lib/work-orders";

type Values = Record<string, string | boolean | null>;
interface Loaded {
  record: Values; events: WorkOrderEventRow[]; names: Record<string, string>; task: { id: string; status: string; dueDate: string } | null; assigneeActive: boolean;
  can: { work: boolean; reassign: boolean; cancel: boolean; addProblemFile: boolean; addRepairFile: boolean }; viewer: { id: string; name: string }; today: string;
  attachments: WorkOrderAttachmentRow[];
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
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [failure, setFailure] = useState<{ error?: string; problems?: WoProblem[] }>({});

  const load = useCallback(async () => {
    try {
      const [r, o] = await Promise.all([fetch(api, { cache: "no-store" }), fetch("/api/work-orders/options", { cache: "no-store" })]);
      if (!r.ok || !o.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Could not load this work order.");
      setData(await r.json()); setUsers(((await o.json()) as { users: { id: string; name: string }[] }).users); setVersion((v) => v + 1);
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

  async function send(url: string, method: "PATCH" | "POST" | "DELETE", body: Record<string, unknown>) {
    setBusy(true); setFailure({});
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, expectedUpdatedAt: data?.record.updatedAt }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string; problems?: WoProblem[] };
      if (!res.ok) { setFailure({ error: out.error ?? "Could not save.", problems: out.problems }); if (res.status === 409) await load(); return; }
      // The task changed with the work order: let the dashboard and the sidebar badge catch up
      window.dispatchEvent(new CustomEvent("task-action"));
      await load();
      router.refresh();
    } catch { setFailure({ error: "Could not save. Check your connection." }); }
    finally { setBusy(false); }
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
        onSaveDraft={(changed) => void send(api, "PATCH", changed)}
        onComplete={(values) => void send(`${api}/complete`, "POST", values)}
        onReassign={(assigneeId) => void send(`${api}/assign`, "POST", { assigneeId })}
        onCancel={(reason) => void send(`${api}/cancel`, "POST", { reason })}
        attachments={data.attachments ?? []}
        onUpload={(file, kind, description) => void uploadFile(file, kind, description)}
        onRemoveAttachment={(attachmentId) => void send(`${api}/attachments/${attachmentId}`, "DELETE", {})}
        onDownloadPdf={() => void downloadPdf()} pdfBusy={pdfBusy}
      />
    </div>
  );
}

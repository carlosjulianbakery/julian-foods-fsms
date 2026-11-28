"use client";

import { useRef, useState } from "react";
import { Camera, Download, FileText, Paperclip } from "lucide-react";
import { ATTACHMENT_TYPES, formatBytes, formatMoment, hasThumbnail } from "@/lib/quality";
import { WO_ATTACHMENT_KINDS, WO_ATTACHMENT_MAX_PER_KIND, woAttachmentHref, type WorkOrderAttachmentRow } from "@/lib/work-orders";

/** Every type the server accepts; HEIC by extension too, because some phones give those photos no type. */
export const WO_FILE_ACCEPT = Object.keys(ATTACHMENT_TYPES).join(",") + ",.heic,.heif";

export interface WorkOrderAttachmentsProps {
  workOrderId: string;
  kind: "problem" | "repair";
  /** Every file of the work order; this section shows those of its own kind. */
  attachments: WorkOrderAttachmentRow[];
  /** Whether the person looking may add a file of this kind now (decided on the server). */
  canAdd: boolean;
  busy?: boolean;
  onUpload: (file: File, kind: "problem" | "repair", description: string) => void;
  onRemove: (attachmentId: string) => void;
  /** For tests: the attachment whose "Remove?" confirmation starts open. */
  initialConfirm?: string | null;
}

/** The photos and PDFs of one kind. On a phone, "Take a photo" opens the camera straight away. */
export function WorkOrderAttachments(p: WorkOrderAttachmentsProps) {
  const [description, setDescription] = useState("");
  const [confirm, setConfirm] = useState<string | null>(p.initialConfirm ?? null);
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const mine = p.attachments.filter((a) => a.kind === p.kind);
  const full = mine.length >= WO_ATTACHMENT_MAX_PER_KIND;
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) { p.onUpload(file, p.kind, description.trim()); setDescription(""); }
    e.target.value = "";
  };

  return (
    <div className="space-y-3 md:col-span-2" data-attachments={p.kind}>
      <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5"><Paperclip className="w-4 h-4 text-gray-400" /> {WO_ATTACHMENT_KINDS[p.kind]} ({mine.length})</h3>
      {mine.length === 0 && <p className="text-sm text-gray-400">No files yet.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {mine.map((a) => (
          <li key={a.id} className="flex gap-3 border border-gray-200 bg-white rounded-lg p-2" data-attachment={a.id}>
            <a href={woAttachmentHref(p.workOrderId, a.id)} target="_blank" rel="noreferrer" className="shrink-0 w-20 h-20 rounded border border-gray-200 bg-gray-50 flex items-center justify-center overflow-hidden" title="Open">
              {hasThumbnail(a.mimeType)
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={woAttachmentHref(p.workOrderId, a.id)} alt={a.fileName} className="w-full h-full object-cover" loading="lazy" data-thumbnail />
                : <FileText className="w-8 h-8 text-gray-400" data-file-icon />}
            </a>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-medium text-gray-900 truncate" title={a.fileName}>{a.fileName}</p>
              {a.description && <p className="text-xs text-gray-600">{a.description}</p>}
              <p className="text-[11px] text-gray-500">{ATTACHMENT_TYPES[a.mimeType ?? ""] ?? "File"} · {formatBytes(a.fileSize)} · added {formatMoment(a.uploadedAt)}{a.uploadedByName ? ` by ${a.uploadedByName}` : ""}</p>
              <div className="flex flex-wrap items-center gap-3">
                <a href={woAttachmentHref(p.workOrderId, a.id, true)} className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 underline min-h-[32px]"><Download className="w-3 h-3" /> Download</a>
                {a.canRemove && confirm !== a.id && <button type="button" disabled={p.busy} data-remove={a.id} className="text-xs font-medium text-red-700 underline min-h-[32px] disabled:opacity-50" onClick={() => setConfirm(a.id)}>Remove</button>}
                {a.canRemove && confirm === a.id && (
                  <span className="inline-flex items-center gap-2 text-xs" data-confirm-remove={a.id}>
                    Remove this file?
                    <button type="button" disabled={p.busy} className="font-semibold text-red-700 underline min-h-[32px]" onClick={() => { p.onRemove(a.id); setConfirm(null); }}>Yes, remove</button>
                    <button type="button" className="underline text-gray-600 min-h-[32px]" onClick={() => setConfirm(null)}>Keep</button>
                  </span>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {p.canAdd && full && <p className="text-xs text-amber-700" data-full>This work order has {WO_ATTACHMENT_MAX_PER_KIND} files here, the most allowed. Remove one to add another.</p>}
      {p.canAdd && !full && (
        <div className="space-y-2" data-add-attachment={p.kind}>
          <label className="block">
            <span className="block text-xs font-medium text-gray-500 mb-1">Description (optional)</span>
            <input type="text" className="input w-full text-base md:text-sm min-h-[44px]" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          {/* Two inputs: one opens the phone's camera directly, the other its photos and files */}
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={pick} data-input="camera" />
          <input ref={picker} type="file" accept={WO_FILE_ACCEPT} className="hidden" onChange={pick} data-input="file" />
          <div className="flex flex-col md:flex-row gap-2">
            <button type="button" disabled={p.busy} onClick={() => camera.current?.click()} className="btn-primary inline-flex items-center justify-center gap-2 text-base md:text-sm min-h-[44px] disabled:opacity-50" data-action="take-photo">
              <Camera className="w-4 h-4" /> {p.busy ? "Working…" : "Take a photo"}
            </button>
            <button type="button" disabled={p.busy} onClick={() => picker.current?.click()} className="btn-secondary text-base md:text-sm min-h-[44px] disabled:opacity-50" data-action="choose-file">Choose a photo or PDF</button>
          </div>
          <p className="text-[11px] text-gray-500">JPEG, PNG, WebP, HEIC or PDF, up to 15 MB each. At most {WO_ATTACHMENT_MAX_PER_KIND} here.</p>
        </div>
      )}
    </div>
  );
}

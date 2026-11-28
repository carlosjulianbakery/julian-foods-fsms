import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import { resolve } from "path";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard/work-orders", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { WorkOrderAttachments, WO_FILE_ACCEPT, type WorkOrderAttachmentsProps } from "@/components/work-orders/WorkOrderAttachments";
import { WorkOrderRecord, type WorkOrderRecordProps } from "@/components/work-orders/WorkOrderRecord";
import { WorkOrdersList } from "@/components/work-orders/WorkOrdersList";
import type { WorkOrderAttachmentRow, WorkOrderRow } from "@/lib/work-orders";

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const file = (id: string, over: Partial<WorkOrderAttachmentRow> = {}): WorkOrderAttachmentRow => ({
  id, kind: "problem", fileName: `${id}.jpg`, fileSize: 2_000_000, mimeType: "image/jpeg", description: "", uploadedAt: "2026-11-28T18:00:00Z", uploadedByName: "Hugo Ayala", canRemove: false, ...over,
});

describe("the attachments section of a work order (real component)", () => {
  const FILES = [
    file("jpg", { description: "Belt worn through", canRemove: true }), file("png", { mimeType: "image/png" }), file("heic", { fileName: "IMG_0042.HEIC", mimeType: "image/heic" }),
    file("pdf", { fileName: "manual page.pdf", mimeType: "application/pdf", fileSize: 5000 }), file("after", { kind: "repair", fileName: "after.webp", mimeType: "image/webp" }),
  ];
  const section = (over: Partial<WorkOrderAttachmentsProps> = {}) => renderToStaticMarkup(<WorkOrderAttachments workOrderId="wo-1" kind="problem" attachments={FILES} canAdd onUpload={noop} onRemove={noop} {...over} />);
  const item = (html: string, id: string) => { const a = html.indexOf(`data-attachment="${id}"`); return html.slice(a, html.indexOf("</li>", a)); };

  it("shows only its own kind, with a count, and every file is reached through the app's own route", () => {
    const html = section();
    expect(text(html)).toContain("Photos of the problem (4)");
    expect(Array.from(html.matchAll(/data-attachment="(\w+)"/g)).map((m) => m[1])).toEqual(["jpg", "png", "heic", "pdf"]);
    expect(text(section({ kind: "repair" }))).toContain("Photos of the repair (1)");
    expect(count(html, 'href="/api/work-orders/wo-1/attachments/jpg"')).toBe(1);
    expect(html).toContain('href="/api/work-orders/wo-1/attachments/jpg?download=1"');
    expect(html).not.toContain("blob.vercel-storage");
    expect(html).not.toContain("/api/quality/");
  });
  it("photos the browser can show get a thumbnail; HEIC and PDF get a file icon and a download link", () => {
    const html = section();
    expect(item(html, "jpg")).toContain('<img src="/api/work-orders/wo-1/attachments/jpg"');
    expect(item(html, "png")).toContain("data-thumbnail");
    for (const id of ["heic", "pdf"]) { expect(item(html, id)).toContain("data-file-icon"); expect(item(html, id)).not.toContain("<img"); expect(item(html, id)).toContain("Download"); }
    expect(text(item(html, "jpg"))).toContain("Belt worn through");
    expect(text(item(html, "jpg"))).toContain("JPEG · 1.9 MB · added 11/28/2026, 10:00 AM PT by Hugo Ayala");
    expect(text(item(html, "pdf"))).toContain("PDF · 5 KB");
  });
  it("the phone camera works from the form: one button opens the camera, the other the photos and files", () => {
    const html = section();
    const camera = /<input[^>]*data-input="camera"[^>]*>/.exec(html)![0];
    expect(camera).toContain('type="file"');
    expect(camera).toContain('accept="image/*"');
    expect(camera).toContain('capture="environment"');
    const picker = /<input[^>]*data-input="file"[^>]*>/.exec(html)![0];
    expect(picker).toContain(`accept="${WO_FILE_ACCEPT}"`);
    expect(picker).not.toContain("capture");
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf", ".heic"]) expect(WO_FILE_ACCEPT).toContain(type);
    expect(text(html)).toContain("Take a photo");
    expect(text(html)).toContain("Choose a photo or PDF");
    expect(text(html)).toContain("JPEG, PNG, WebP, HEIC or PDF, up to 15 MB each. At most 10 here.");
    expect(count(html.slice(html.indexOf("data-add-attachment")), "min-h-[44px]")).toBe(3); // thumb-sized
  });
  it("someone who may not add files sees them but gets no camera, no picker and no description box", () => {
    const html = section({ canAdd: false });
    expect(html).not.toContain("data-add-attachment");
    expect(html).not.toMatch(/<input/);
    expect(count(html, "data-attachment=")).toBe(4);
  });
  it("Remove is offered only on the files this person may remove, and asks before removing", () => {
    const html = section();
    expect(Array.from(html.matchAll(/data-remove="(\w+)"/g)).map((m) => m[1])).toEqual(["jpg"]);
    const asking = section({ initialConfirm: "jpg" });
    expect(text(asking)).toContain("Remove this file? Yes, remove Keep");
    expect(asking).not.toContain('data-remove="jpg"');
    expect(section({ initialConfirm: "png" })).not.toContain("data-confirm-remove"); // not theirs to remove
  });
  it("ten of a kind: the add buttons give way to an explanation; with none, it says so", () => {
    const ten = Array.from({ length: 10 }, (_, i) => file(`f${i}`));
    const html = section({ attachments: ten });
    expect(html).toContain("data-full");
    expect(text(html)).toContain("This work order has 10 files here, the most allowed. Remove one to add another.");
    expect(html).not.toContain("data-add-attachment");
    expect(section({ attachments: ten, kind: "repair" })).toContain("data-add-attachment"); // the other kind still has room
    expect(text(section({ attachments: [] }))).toContain("No files yet.");
  });
});

describe("the record with phase 2 (real component)", () => {
  const RECORD = {
    id: "wo-1", reference: "WO-2026-001", facility: "624", requestType: "machinery_equipment", equipmentName: "Mixer 2", problem: "The belt slips under load.", priority: "high", status: "open", dueDate: "2026-11-28",
    requestedById: "carlos", requestedByName: "Carlos Gomory", requestedAt: "2026-11-28T18:00:00.000Z", assigneeId: "hugo", assigneeName: "Hugo Ayala", startedAt: null, startDate: null, startTime: null, stopTime: null,
    repairedByKind: null, repairedByUserId: null, repairedByName: "", toolsAccounted: null, workDescription: "", completedDate: null, signatureName: "", signedById: null, signedAt: null, cancelledAt: null,
    cancelReason: null, updatedAt: "2026-11-28T18:00:00.000Z",
  };
  const record = (over: Partial<WorkOrderRecordProps> = {}, fields: Record<string, string | boolean | null> = {}) => renderToStaticMarkup(
    <WorkOrderRecord record={{ ...RECORD, ...fields }} events={[]} users={[{ id: "hugo", name: "Hugo Ayala" }]} viewer={{ id: "hugo", name: "Hugo Ayala" }} can={{ work: true, reassign: true, cancel: false, addProblemFile: true, addRepairFile: false }}
      assigneeActive today="2026-11-28" onStart={noop} onSaveDraft={noop} onComplete={noop} onReassign={noop} onCancel={noop} onUpload={noop} onRemoveAttachment={noop} {...over} />,
  );
  it("photos of the problem sit in Step 1, and can be added there by those who may", () => {
    const html = record({ attachments: [file("a")] });
    const step1 = html.slice(html.indexOf('data-section="request"'), html.indexOf('data-section="assignment"'));
    expect(step1).toContain('data-attachments="problem"');
    expect(step1).toContain('data-add-attachment="problem"');
    expect(step1).toContain('data-attachment="a"');
    expect(html).not.toContain('data-attachments="repair"'); // Step 2 is not shown before Start
    expect(record({ can: { work: false, reassign: false, cancel: false, addProblemFile: false, addRepairFile: false } })).not.toContain("data-add-attachment");
  });
  it("photos of the repair sit in Step 2, added by the person doing the work once it is in progress", () => {
    const html = record({ can: { work: true, reassign: true, cancel: false, addProblemFile: true, addRepairFile: true }, attachments: [file("b", { kind: "repair" })] }, { status: "in_progress", startedAt: "2026-11-28T18:05:00.000Z" });
    const step2 = html.slice(html.indexOf('data-section="action"'), html.indexOf("data-change-log"));
    expect(step2).toContain('data-attachments="repair"');
    expect(step2).toContain('data-add-attachment="repair"');
    expect(step2).toContain('data-attachment="b"');
    expect(count(html, "data-add-attachment=")).toBe(2);
  });
  it("Completed: the files stay visible, nothing can be added (the server lets only an admin add)", () => {
    const done = { status: "completed", startDate: "2026-11-28", completedDate: "2026-11-28", signedAt: "2026-11-28T19:00:00.000Z", signatureName: "Hugo Ayala" };
    const html = record({ can: { work: true, reassign: true, cancel: false, addProblemFile: false, addRepairFile: false }, attachments: [file("a"), file("b", { kind: "repair" })] }, done);
    expect(count(html, "data-attachment=")).toBe(2);
    expect(html).not.toContain("data-add-attachment");
    expect(html).not.toContain("data-remove=");
    const admin = record({ can: { work: true, reassign: true, cancel: true, addProblemFile: true, addRepairFile: true }, attachments: [file("a", { canRemove: true })] }, done);
    expect(count(admin, "data-add-attachment=")).toBe(2);
    expect(admin).toContain('data-remove="a"');
  });
  it("Download PDF is in the heading when the page gives it, says so while it is being prepared, and is absent otherwise", () => {
    const html = record({ onDownloadPdf: noop });
    expect(count(html, "data-download-pdf")).toBe(1);
    expect(text(html)).toContain("Download PDF");
    expect(html.indexOf("data-download-pdf")).toBeLessThan(html.indexOf('data-section="request"'));
    const busy = record({ onDownloadPdf: noop, pdfBusy: true });
    expect(text(busy)).toContain("Preparing the PDF…");
    expect(busy).toMatch(/<button[^>]*data-download-pdf[^>]*disabled=""/);
    expect(record()).not.toContain("data-download-pdf");
    // cancelled and completed work orders can be downloaded too
    expect(record({ onDownloadPdf: noop }, { status: "cancelled", cancelledAt: "2026-11-28T19:00:00.000Z", cancelReason: "Duplicate" })).toContain("data-download-pdf");
  });
  it("the page wires the upload, the removal and the PDF to the work order's own routes and the 624 exporter", () => {
    const page = readFileSync(resolve(__dirname, "../../../app/(dashboard)/dashboard/work-orders/WorkOrderPage.tsx"), "utf8");
    expect(page).toContain("handleUploadUrl: `${api}/attachments/upload-token`");
    expect(page).toContain('access: "private"');
    expect(page).toContain("const res = await fetch(`${api}/attachments`, { method: \"POST\"");
    expect(page).toContain('onRemoveAttachment={(attachmentId) => void send(`${api}/attachments/${attachmentId}`, "DELETE", {})}');
    expect(page).toContain("const res = await fetch(`${api}/pdf`");
    expect(page).toContain('const { exportFormPdf } = await import("@/components/forms624/pdfExport624");');
    expect(page).not.toMatch(/\/api\/quality|QualityAttachments/);
  });
});

describe("Export CSV on the list (real component)", () => {
  const row = (n: number, over: Partial<WorkOrderRow> = {}): WorkOrderRow => ({
    id: `wo-${n}`, reference: `WO-2026-00${n}`, facility: "624", requestType: "machinery_equipment", equipmentName: "Mixer", problem: "p", priority: "medium", status: "open", dueDate: "2026-12-05",
    requestedById: "carlos", requestedByName: "Carlos Gomory", requestedAt: "2026-11-28T18:00:00Z", assigneeId: "hugo", assigneeName: "Hugo Ayala", completedDate: null, updatedAt: "2026-11-28T18:00:00Z", ...over,
  });
  const href = (html: string) => (/<a href="([^"]*)" data-export="work-orders"/.exec(html)?.[1] ?? "").replace(/&amp;/g, "&");
  it("one Export CSV link that carries the filters the list is showing", () => {
    const plain = renderToStaticMarkup(<WorkOrdersList rows={[row(1)]} today="2026-11-28" viewerId="hugo" onOpen={noop} />);
    expect(count(plain, "data-export=")).toBe(1);
    expect(plain).toContain(">Export CSV</a>");
    expect(href(plain)).toBe("/api/work-orders/export");
    const filtered = renderToStaticMarkup(<WorkOrdersList rows={[row(1)]} today="2026-11-28" viewerId="hugo" onOpen={noop} initialFilters={{ status: "open", priority: "medium", facility: "624", assignedToMe: true, showCancelled: true }} />);
    expect(href(filtered)).toBe("/api/work-orders/export?status=open&priority=medium&facility=624&assignedToMe=1&showCancelled=1");
  });
  it("it is there when nothing matches, so an empty export is possible, and it never names the records itself", () => {
    const none = renderToStaticMarkup(<WorkOrdersList rows={[row(1)]} today="2026-11-28" viewerId="hugo" onOpen={noop} initialFilters={{ status: "completed" }} />);
    expect(none).toContain("No work orders match these filters.");
    expect(href(none)).toBe("/api/work-orders/export?status=completed");
    expect(href(none)).not.toMatch(/wo-1|ids?=/);
  });
});

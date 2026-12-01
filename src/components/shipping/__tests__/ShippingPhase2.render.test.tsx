/** Shipping Form, phase 2: what the screens show for photos, the PDF button and the CSV export (rendered to HTML, no browser). */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard/shipping", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { ShipmentAttachments, SHIP_FILE_ACCEPT, type ShipmentAttachmentsProps } from "@/components/shipping/ShipmentAttachments";
import { ShipmentForm } from "@/components/shipping/ShipmentForm";
import { ShipmentRecord, type ShipmentRecordProps } from "@/components/shipping/ShipmentRecord";
import { ShipmentsList, type ShipmentsListData } from "@/components/shipping/ShipmentsList";
import { CHECK_FIELDS, formValues, type ShipAttachmentRow } from "@/lib/shipping";

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const file = (over: Partial<ShipAttachmentRow> = {}): ShipAttachmentRow => ({ id: "f1", fileName: "trailer.jpg", fileSize: 2_400_000, mimeType: "image/jpeg", description: "Trailer floor", uploadedAt: "2026-12-01T21:00:00.000Z", uploadedByName: "Hugo Ayala", canRemove: true, ...over });
const FILES = [file(), file({ id: "f2", fileName: "IMG_0042.HEIC", mimeType: "image/heic", description: "" }), file({ id: "f3", fileName: "bol.pdf", mimeType: "application/pdf", fileSize: 300_000, description: "Signed BOL" })];
const TICKED = Object.fromEntries(CHECK_FIELDS.map((f) => [f, true]));
const RECORD: Record<string, unknown> = {
  id: "s1", reference: "SHIP-2026-007", status: "submitted", dateShipped: "2026-12-01", carrierId: null, carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77",
  employeeName: "Hugo Ayala", notes: "", ...TICKED, transportType: "room_temperature", temperatureF: null, temperatureLimitF: null, temperatureOutOfRange: false, poStatus: "full", uncheckedCount: 0, explanation: "",
  needsAttention: false, submittedByName: "Hugo Ayala", submittedAt: "2026-12-01T22:05:00.000Z",
};

describe("the photos of a shipment", () => {
  const render = (over: Partial<ShipmentAttachmentsProps> = {}) => renderToStaticMarkup(<ShipmentAttachments recordId="s1" attachments={FILES} canAdd onUpload={noop} onRemove={noop} {...over} />);

  it("'Pictures: n attached' is worked out from the files; there is no box to tick", () => {
    expect(text(render())).toContain("Pictures: 3 attached");
    expect(render()).toContain('data-pictures="3"');
    expect(text(render({ attachments: [] }))).toContain("Pictures: none attached");
    expect(render()).not.toContain('type="checkbox"');
  });

  it("'Take a photo' opens the camera and 'Choose a photo or PDF' the library: two inputs, both tall enough for a thumb", () => {
    const html = render();
    expect(html).toMatch(/<input[^>]*type="file"[^>]*accept="image\/\*"[^>]*capture="environment"[^>]*data-input="camera"/);
    expect(html).toMatch(/<input[^>]*type="file"[^>]*data-input="file"/);
    expect(html).toContain(`accept="${SHIP_FILE_ACCEPT}"`);
    expect(SHIP_FILE_ACCEPT).toBe("image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif");
    expect(html).toMatch(/<button[^>]*class="[^"]*min-h-\[44px\][^"]*"[^>]*data-action="take-photo"/);
    expect(html).toMatch(/<button[^>]*class="[^"]*min-h-\[44px\][^"]*"[^>]*data-action="choose-file"/);
    expect(text(html)).toContain("Take a photo");
    expect(text(html)).toContain("Choose a photo or PDF");
    expect(text(html)).toContain("JPEG, PNG, WebP, HEIC or PDF, up to 15 MB each. At most 10 per shipment.");
    // every button and link in the section is at least 44 px tall
    for (const tag of html.match(/<(?:button|a) [^>]*class="[^"]*"[^>]*>/g)!.filter((t) => !t.includes("w-20 h-20"))) expect(tag, tag).toContain("min-h-[44px]");
  });

  it("a photo shows as a thumbnail; HEIC and PDF show a file icon; each can be opened and downloaded only through the app", () => {
    const html = render();
    expect(count(html, "data-thumbnail")).toBe(1);
    expect(count(html, "data-file-icon")).toBe(2);
    expect(html).toContain('src="/api/shipping/s1/attachments/f1"');
    expect(html).toContain('href="/api/shipping/s1/attachments/f3?download=1"');
    expect(html).not.toContain("blob.vercel-storage.com");
    expect(text(html)).toContain("JPEG · 2.3 MB · added 12/01/2026, 1:00 PM PT by Hugo Ayala");
    expect(text(html)).toContain("Signed BOL");
  });

  it("Remove asks first and is shown only where the server allows it", () => {
    expect(count(render(), "data-remove=")).toBe(3);
    expect(render({ initialConfirm: "f2" })).toContain('data-confirm-remove="f2"');
    const locked = render({ canAdd: false, attachments: FILES.map((f) => ({ ...f, canRemove: false })), lockedNote: "This shipment is submitted and locked: only an admin can add or remove files." });
    expect(locked).not.toContain("data-remove=");
    expect(locked).not.toContain("data-add-attachment");
    expect(locked).not.toMatch(/<input/);
    expect(text(locked)).toContain("This shipment is submitted and locked: only an admin can add or remove files.");
  });

  it("at ten files nothing more can be added until one is removed", () => {
    const html = render({ attachments: Array.from({ length: 10 }, (_, i) => file({ id: `f${i}` })) });
    expect(html).toContain("data-full");
    expect(html).not.toContain("data-add-attachment");
  });
});

describe("where the photos, the PDF and the export appear", () => {
  it("the draft form has the photos section, so pictures can be attached before submitting; a draft has no PDF button", () => {
    const html = renderToStaticMarkup(
      <ShipmentForm values={formValues({ dateShipped: "2026-12-01" })} onChange={noop} carriers={[]} customers={[]} today="2026-12-01" createdByName="Hugo Ayala" createdAt="2026-12-01T18:00:00.000Z" duplicates={[]} canDiscard
        onSubmit={noop} onDiscard={noop} recordId="d1" attachments={[file()]} canChangeFiles onUpload={noop} onRemoveAttachment={noop} initialConfirmDiscard />,
    );
    expect(html).toContain('data-section="attachments"');
    expect(text(html)).toContain("Pictures: 1 attached");
    expect(html).toContain('data-action="take-photo"');
    expect(html).not.toContain("data-download-pdf");
    // Discarding says that the file goes with the draft
    expect(text(html)).toContain("Discard this draft? It is deleted, with its file, and cannot be brought back.");
  });

  const record = (over: Partial<ShipmentRecordProps> = {}, rec: Record<string, unknown> = {}) => renderToStaticMarkup(
    <ShipmentRecord record={{ ...RECORD, ...rec }} events={[]} duplicates={[]} can={{ correct: false, void: false }} carriers={[]} customers={[]} today="2026-12-01" onCorrect={noop} onVoid={noop}
      attachments={[file({ canRemove: false })]} onDownloadPdf={noop} {...over} />,
  );

  it("a submitted shipment has the Download PDF button and its files, read-only for a non-admin", () => {
    const html = record();
    expect(html).toMatch(/<button[^>]*data-download-pdf[^>]*class="[^"]*min-h-\[44px\]/);
    expect(text(html)).toContain("Download PDF");
    expect(text(html)).toContain("Pictures: 1 attached");
    expect(html).not.toContain("data-add-attachment");
    expect(html).not.toContain("data-remove=");
    expect(text(html)).toContain("This shipment is submitted and locked: only an admin can add or remove files.");
    expect(text(record({ pdfBusy: true }))).toContain("Preparing the PDF…");
  });

  it("an admin can add and remove files on a submitted shipment", () => {
    const html = record({ canChangeFiles: true, attachments: [file()] });
    expect(html).toContain("data-add-attachment");
    expect(html).toContain('data-remove="f1"');
  });

  it("a void shipment keeps its PDF and its files, and says that files can no longer change — for an admin too", () => {
    const html = record({ canChangeFiles: false, can: { correct: true, void: true } }, { status: "void", voidedAt: "2026-12-03T17:00:00.000Z", voidReason: "Entered twice" });
    expect(html).toContain("data-download-pdf");
    expect(html).not.toContain("data-add-attachment");
    expect(text(html)).toContain("This shipment is void: files can no longer be added or removed.");
  });

  it("a record without the PDF action (or still a draft) shows no button", () => {
    expect(record({ onDownloadPdf: undefined })).not.toContain("data-download-pdf");
    expect(record({}, { status: "draft", reference: null })).not.toContain("data-download-pdf");
  });

  it("the record says in words why it needs attention", () => {
    const html = record({}, { uncheckedCount: 2, temperatureOutOfRange: true, temperatureF: 44.5, temperatureLimitF: 41, transportType: "refrigerated", poStatus: "partial", needsAttention: true });
    expect(text(html)).toContain("Needs attention: 2 boxes are not checked; Temperature out of range (44.5°F, limit 41°F); Partial PO shipped.");
    expect(record()).not.toContain("data-attention");
  });

  it("the list has an Export CSV button that carries the filters as they are (and never a list of ids)", () => {
    const data: ShipmentsListData = { records: [], drafts: [], total: 0, page: 1, pages: 1, pageSize: 50, range: { from: "2026-09-02", to: null, defaultDays: 90, isDefault: true }, today: "2026-12-01", now: "2026-12-01T22:10:00.000Z" };
    const list = (filters = {}) => renderToStaticMarkup(<ShipmentsList data={data} filters={filters} onFilters={noop} carriers={[]} onOpen={noop} onDiscard={noop} />);
    expect(list()).toMatch(/<a[^>]*href="\/api\/shipping\/export"[^>]*data-export="shipping"[^>]*class="[^"]*min-h-\[44px\]|<a[^>]*data-export="shipping"/);
    expect(list()).toContain('href="/api/shipping/export"');
    expect(list({ q: "acme", status: "void", attention: true, from: "2026-11-01", page: 4 })).toContain('href="/api/shipping/export?from=2026-11-01&amp;q=acme&amp;status=void&amp;attention=1"');
    expect(text(list())).toContain("Export CSV");
  });
});

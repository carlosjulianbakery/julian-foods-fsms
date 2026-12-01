/** Shipping Form, phase 2: the pure rules of attachments, the PDF layout, the CSV columns and the SQL as applied. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES } from "@/lib/quality";
import { csvCell } from "@/lib/quality-export";
import { Q_PDF, pdfCapacity } from "@/lib/quality-pdf";
import { CHECK_FIELDS, SHIP_ATTACHMENT_MAX, attentionReasons, picturesLabel, shipAttachmentFolder, shipAttachmentHref, shipAttachmentPathname, shipAttachmentProblem, shippingCan } from "@/lib/shipping";
import { SHIP_COLUMNS, shipExportFileName, shipExportHref, shipmentsCsv, type ShipExportRow } from "@/lib/shipping-export";
import { CHECKED, NOT_CHECKED, buildShipmentPdfHtml, shipmentPdfBlocks, shipmentPdfPages, type ShipmentPdfInput } from "@/lib/shipping-pdf";
import { SHIPPING_PHASE2_SQL, SHIPPING_TABLES_SQL } from "@/lib/shipping-sql";

const TICKED = Object.fromEntries(CHECK_FIELDS.map((f) => [f, true]));
const RECORD: Record<string, unknown> = {
  id: "s1", reference: "SHIP-2026-007", status: "submitted", dateShipped: "2026-12-01", carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77", employeeName: "Hugo Ayala",
  notes: "", ...TICKED, transportType: "room_temperature", temperatureF: null, temperatureUnit: "F", temperatureLimitF: null, temperatureOutOfRange: false, poStatus: "full", uncheckedCount: 0, explanation: "",
  needsAttention: false, submittedByName: "Hugo Ayala", submittedAt: "2026-12-01T22:05:00.000Z", correctedAt: null, voidedAt: null, voidedById: null, voidReason: null,
};
const input = (record: Record<string, unknown> = {}, over: Partial<ShipmentPdfInput> = {}): ShipmentPdfInput => ({
  record: { ...RECORD, ...record }, names: { carlos: "Carlos Gomory" }, attachments: [], events: [], generatedAt: "2026-12-02T17:30:00.000Z", generatedBy: "Emma Employee", ...over,
});
const textOf = (p: ShipmentPdfInput) => shipmentPdfBlocks(p).map((b) => b.text).join("\n");
const WORDS = "The driver arrived late and the dock was busy so the pallets were staged by door four before loading began";

describe("attachments: the rules", () => {
  it("the limits and types are the ones the Quality and Work Order areas use, by import; ten files per shipment", () => {
    expect(SHIP_ATTACHMENT_MAX).toBe(10);
    expect(ATTACHMENT_MAX_BYTES).toBe(15 * 1024 * 1024);
    expect(Object.keys(ATTACHMENT_TYPES).sort()).toEqual(["application/pdf", "image/heic", "image/heif", "image/jpeg", "image/png", "image/webp"]);
    const ok = { fileName: "a.jpg", fileSize: 1000, mimeType: "image/jpeg" };
    expect(shipAttachmentProblem(ok, 0)).toBeNull();
    expect(shipAttachmentProblem(ok, 9)).toBeNull();
    expect(shipAttachmentProblem(ok, 10)).toBe("This shipment already has 10 files, the most allowed. Remove one first.");
    expect(shipAttachmentProblem({ ...ok, fileSize: ATTACHMENT_MAX_BYTES + 1 }, 0)).toBe("The file is too large (15 MB at most).");
    expect(shipAttachmentProblem({ ...ok, mimeType: "image/gif" }, 0)).toBe("That file type is not allowed. Use JPEG, PNG, WebP, HEIC or PDF.");
    expect(shipAttachmentProblem({ ...ok, fileName: "x".repeat(201) }, 0)).toBe("The file name is too long (200 characters at most).");
    expect(shipAttachmentProblem({}, 0)).toBe("The file has no name.");
  });
  it("files live under shipping/<record id>/ and are reached only through the app's own route", () => {
    expect(shipAttachmentFolder("abc")).toBe("shipping/abc/");
    expect(shipAttachmentPathname("https://s1.private.blob.vercel-storage.com/shipping/abc/Dock%20photo-x1.jpg", "abc")).toBe("shipping/abc/Dock photo-x1.jpg");
    for (const url of ["https://s1.private.blob.vercel-storage.com/shipping/abcd/a.jpg", "https://s1.private.blob.vercel-storage.com/work-orders/abc/a.jpg", "https://example.com/shipping/abc/a.jpg", "http://s1.private.blob.vercel-storage.com/shipping/abc/a.jpg", "x", null, 5]) {
      expect(shipAttachmentPathname(url, "abc"), String(url)).toBeNull();
    }
    expect(shipAttachmentHref("abc", "f1")).toBe("/api/shipping/abc/attachments/f1");
    expect(shipAttachmentHref("abc", "f1", true)).toBe("/api/shipping/abc/attachments/f1?download=1");
  });
  it("who may add or remove: anyone on a draft, an admin once submitted, nobody once void", () => {
    const admin = { id: "a", role: "ADMIN" }, supervisor = { id: "s", role: "SUPERVISOR" }, employee = { id: "e", role: "EMPLOYEE" };
    const matrix = (status: string) => [admin, supervisor, employee].map((v) => shippingCan.changeAttachments(v, { status }));
    expect(matrix("draft")).toEqual([true, true, true]);
    expect(matrix("submitted")).toEqual([true, false, false]);
    expect(matrix("void")).toEqual([false, false, false]);
    expect(matrix("something else")).toEqual([false, false, false]);
    expect(["draft", "submitted", "void"].map((status) => shippingCan.pdf(employee, { status }))).toEqual([false, true, true]);
    expect(shippingCan.exportCsv(employee)).toBe(true);
  });
  it("'Pictures taken and submitted' follows from the files attached", () => {
    expect(picturesLabel(0)).toBe("Pictures: none attached");
    expect(picturesLabel(1)).toBe("Pictures: 1 attached");
    expect(picturesLabel(7)).toBe("Pictures: 7 attached");
  });
  it("the reasons a shipment needs attention, in words", () => {
    expect(attentionReasons({ uncheckedCount: 0, poStatus: "full", temperatureOutOfRange: false })).toEqual([]);
    expect(attentionReasons({ uncheckedCount: 2, poStatus: "partial", temperatureOutOfRange: true, temperatureF: 44.5, temperatureLimitF: 41 })).toEqual(["2 boxes are not checked", "Temperature out of range (44.5°F, limit 41°F)", "Partial PO shipped"]);
    expect(attentionReasons({ uncheckedCount: 1, poStatus: null, temperatureOutOfRange: false })).toEqual(["1 box is not checked"]);
  });
});

describe("the PDF: what it shows", () => {
  it("the header block, the ten boxes each as checked or not, transport, PO status, notes, pictures, attachments and the change log", () => {
    const t = textOf(input());
    for (const part of ["SHIP-2026-007", "Status: Submitted", "Date shipped: 12/01/2026", "Submitted 12/01/2026, 2:05 PM PT by Hugo Ayala", "FedEx Freight", "Acme Foods", "INV-1001", "PO-77", "Hugo Ayala",
      "Vehicle inspection", "Attached documentation", "Transport", "Room Temperature", "No reading (Room Temperature)", "PO shipment status", "Full PO Shipped", "none attached", "Attachments (0)", "Change log (0)"]) expect(t, part).toContain(part);
    const rows = shipmentPdfBlocks(input()).filter((b) => b.kind === "row" && (b.group === "table:vehicle" || b.group === "table:documents"));
    expect(rows).toHaveLength(10);
    expect(rows.every((b) => b.text.endsWith(`| ${CHECKED}`))).toBe(true);
    expect(rows[0].text).toBe("Vehicle is Clean | [X] Checked");
    expect(rows.map((b) => b.text).join(" ")).toContain("Product approved for release by Production Manager (if product is stored in 3021, proceed to mark as Released)");
    expect(t).toContain("No");
    expect(t).not.toContain("OUT OF RANGE");
    expect(shipmentPdfBlocks(input()).some((b) => b.group === "field:explanation")).toBe(false);
    expect(t).not.toMatch(/facility/i);
  });
  it("unchecked boxes say NOT CHECKED, the out-of-range marker is shown with the limit used, and the explanation is printed", () => {
    const p = input({ docCoa: false, vehicleInsectFree: false, uncheckedCount: 2, transportType: "frozen", temperatureF: 3.5, temperatureLimitF: 0, temperatureOutOfRange: true, poStatus: "partial", notes: "Half now.", explanation: "COA by email; unit still pulling down.", needsAttention: true });
    const blocks = shipmentPdfBlocks(p);
    const rows = blocks.filter((b) => b.group === "table:vehicle" || b.group === "table:documents").map((b) => b.text);
    expect(rows.filter((r) => r.endsWith(NOT_CHECKED))).toEqual([`Free of Insects | ${NOT_CHECKED}`, `COA Included / Extension Letter | ${NOT_CHECKED}`]);
    expect(rows.filter((r) => r.endsWith(CHECKED))).toHaveLength(8);
    const t = blocks.map((b) => b.text).join("\n");
    expect(t).toContain("3.5°F");
    expect(t).toContain("0°F or below");
    expect(t).toContain("YES — OUT OF RANGE (3.5°F is above 0°F)");
    expect(t).toContain("COA by email; unit still pulling down.");
    // a long value wraps onto more lines; together they are the whole sentence
    expect(blocks.filter((x) => x.group === "field:needsAttention").map((x) => x.text).join(" ")).toBe("YES — 2 boxes are not checked; Temperature out of range (3.5°F, limit 0°F); Partial PO shipped");
    expect(t).toContain("Partial PO Shipped (add detail in Notes)");
  });
  it("the attachment list: file name, description, type and size, who added it and when; never the storage address or the file itself", () => {
    const p = input({}, { attachments: [
      { fileName: "trailer.jpg", fileSize: 2_400_000, mimeType: "image/jpeg", description: "Trailer floor", uploadedAt: "2026-12-01T21:00:00.000Z", uploadedByName: "Hugo Ayala" },
      { fileName: "bol.pdf", fileSize: 300_000, mimeType: "application/pdf", description: "", uploadedAt: "2026-12-02T17:00:00.000Z", uploadedByName: "Carlos Gomory" },
    ] });
    const rows = shipmentPdfBlocks(p).filter((b) => b.group === "table:attachments").map((b) => b.text);
    expect(rows).toEqual(["trailer.jpg Trailer floor | JPEG · 2.3 MB | Hugo Ayala | 12/01/2026, 1:00 PM PT", "bol.pdf | PDF · 293 KB | Carlos Gomory | 12/02/2026, 9:00 AM PT"]);
    expect(textOf(p)).toContain("Attachments (2)");
    expect(textOf(p)).toContain("2 attached");
    const html = buildShipmentPdfHtml(p);
    expect(html).not.toMatch(/<img|blob\.vercel-storage|data:image/);
  });
  it("the change log table: when (Pacific, 12-hour), who, what, each old and new value, and the reason", () => {
    const p = input({}, { events: [
      { action: "corrected", userName: "Carlos Gomory", createdAt: "2026-12-02T17:00:00.000Z", note: "Wrong customer name", changes: [{ field: "customerName", from: "Acme Foods", to: "Acme Foods Inc." }, { field: "temperatureF", from: null, to: "44" }] },
      { action: "submitted", userName: "Hugo Ayala", createdAt: "2026-12-01T22:05:00.000Z", note: null, changes: [] },
    ] });
    const rows = shipmentPdfBlocks(p).filter((b) => b.group === "table:history").map((b) => b.text);
    expect(rows[0]).toBe("12/02/2026, 9:00 AM PT | Carlos Gomory | Corrected | Customer name: Acme Foods → Acme Foods Inc. Temperature: (empty) → 44°F | Wrong customer name");
    expect(rows[1]).toBe("12/01/2026, 2:05 PM PT | Hugo Ayala | Submitted | — | —");
  });
  it("a void shipment: the VOID banner with who, when and the reason, the VOID badge, and VOID in every page footer", () => {
    const p = input({ status: "void", voidedAt: "2026-12-03T17:00:00.000Z", voidedById: "carlos", voidReason: "Entered twice by mistake", notes: `${WORDS}. `.repeat(45) });
    const banner = shipmentPdfBlocks(p).filter((b) => b.kind === "banner").map((b) => b.text);
    expect(banner).toEqual(["VOID — on 12/03/2026, 9:00 AM PT by Carlos Gomory. It is kept for the record.", "Reason: Entered twice by mistake"]);
    const html = buildShipmentPdfHtml(p);
    expect(html).toContain('<span class="badge void">VOID</span>');
    const footers = html.match(/<p class="footer">[\s\S]*?<\/p>/g)!;
    expect(footers.length).toBeGreaterThanOrEqual(2);
    expect(footers.every((f) => /SHIP-2026-007 &nbsp;\|&nbsp; VOID &nbsp;\|&nbsp; Julian Bakery — Shipping/.test(f))).toBe(true);
    // a submitted one has neither
    const plain = buildShipmentPdfHtml(input());
    expect(plain).not.toContain("data-void-banner");
    expect(plain.match(/<p class="footer">[\s\S]*?<\/p>/g)!.some((f) => f.includes("VOID"))).toBe(false);
  });
});

describe("the PDF: nothing is cut between pages", () => {
  const long = input(
    { notes: `${WORDS}. `.repeat(46), explanation: `${WORDS}; `.repeat(40), docCoa: false, uncheckedCount: 1, needsAttention: true },
    {
      attachments: Array.from({ length: 10 }, (_, i) => ({ fileName: `dock-photo-with-a-rather-long-file-name-number-${i + 1}.jpg`, fileSize: 1_000_000 + i, mimeType: "image/jpeg", description: i % 2 ? WORDS : "", uploadedAt: "2026-12-01T21:00:00.000Z", uploadedByName: "Hugo Ayala" })),
      events: Array.from({ length: 160 }, (_, i) => ({
        action: i % 3 ? "corrected" : "attachment_added", userName: "Carlos Gomory", createdAt: new Date(Date.UTC(2026, 11, 2, 17, i)).toISOString(), note: i % 4 ? `Reason number ${i}: ${WORDS}` : null,
        changes: [{ field: "notes", from: `Old note ${i}`, to: `${WORDS} (${i})` }, { field: "docCoa", from: true, to: false }],
      })),
    },
  );
  const pages = shipmentPdfPages(long);

  it("a long shipment runs over many pages and no page holds more than fits", () => {
    expect(pages.length).toBeGreaterThan(8);
    for (const [i, pg] of pages.entries()) {
      expect(pg.used, `page ${i + 1}`).toBeLessThanOrEqual(pdfCapacity);
      expect(pg.used, `page ${i + 1}`).toBe(pg.items.reduce((sum, item) => sum + item.height, 0));
      expect(pg.items.length, `page ${i + 1}`).toBeGreaterThan(0);
    }
  });
  it("every block is one whole line or one whole row: its height is fixed and it sits on exactly one page", () => {
    const blocks = shipmentPdfBlocks(long);
    const placed = pages.flatMap((pg) => pg.items.filter((i) => i.kind !== "repeat"));
    expect(placed).toHaveLength(blocks.length);
    expect(placed.map((i) => i.text)).toEqual(blocks.map((b) => b.text));
    // a field line is a single line of text; a table row is never taller than a page
    for (const b of blocks) {
      if (b.kind === "field") expect([Q_PDF.fieldLine, Q_PDF.fieldLine + Q_PDF.fieldTop]).toContain(b.height);
      expect(b.height).toBeLessThan(pdfCapacity);
    }
  });
  it("the long notes and the long explanation are all there, word for word, in order", () => {
    const blocks = shipmentPdfBlocks(long);
    const joined = (key: string) => blocks.filter((b) => b.group === `field:${key}`).map((b) => b.text).join(" ").replace(/\s+/g, " ").trim();
    expect(joined("notes")).toBe(String(long.record.notes).replace(/\s+/g, " ").trim());
    expect(joined("explanation")).toBe(String(long.record.explanation).replace(/\s+/g, " ").trim());
    expect(blocks.filter((b) => b.group === "field:notes").length).toBeGreaterThan(40);
  });
  it("all 160 log rows and all 10 files are printed", () => {
    const blocks = shipmentPdfBlocks(long);
    const html = buildShipmentPdfHtml(long);
    expect(new Set(blocks.filter((b) => b.group === "table:history").map((b) => b.text.split(" | ")[0])).size).toBe(160);
    for (let r = 0; r < 160; r++) expect(html).toContain(`data-row="history:${r}"`);
    for (let r = 0; r < 10; r++) expect(html).toContain(`data-row="attachments:${r}"`);
  });
  it("a heading never ends a page, and a table that goes on repeats its title and column headings at the top", () => {
    for (const [i, pg] of pages.entries()) {
      const last = pg.items[pg.items.length - 1];
      expect(["section", "tableHead"], `page ${i + 1} ends with ${last.kind}`).not.toContain(last.kind);
      const first = pg.items[0];
      if (i > 0 && first.group === "table:history") {
        expect(first.kind, `page ${i + 1}`).toBe("repeat");
        expect(first.text).toBe("Change log (160) (continued) | Date and time (PT) | Person | Action | Field: from → to | Note");
      }
    }
    expect(pages.filter((pg) => pg.items[0].kind === "repeat").length).toBeGreaterThan(5);
  });
  it("every page is a fixed A4 block with its own 'Page n of N' footer", () => {
    const html = buildShipmentPdfHtml(long);
    const footers = html.match(/<p class="footer">[\s\S]*?<\/p>/g)!;
    expect(footers).toHaveLength(pages.length);
    footers.forEach((f, i) => expect(f).toContain(`Page ${i + 1} of ${pages.length}`));
    expect(html.match(/<div class="page" data-page="\d+">/g)).toHaveLength(pages.length);
    expect(html).toContain(`width: ${Q_PDF.pageWidth}px; height: ${Q_PDF.pageHeight}px;`);
    expect(html).toContain("Generated 12/02/2026, 9:30 AM PT by Emma Employee");
  });
  it("text that looks like markup is printed as text", () => {
    const html = buildShipmentPdfHtml(input({ customerName: "<script>alert(1)</script> & Sons", notes: "<b>bold</b>" }));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; Sons");
    expect(html).toContain("&lt;b&gt;bold&lt;/b&gt;");
  });
});

describe("the CSV: columns and the export link", () => {
  const ROW: ShipExportRow = {
    reference: "SHIP-2026-007", status: "submitted", dateShipped: "2026-12-01", carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77", employeeName: "Hugo Ayala",
    transportType: "refrigerated", temperatureF: 38.5, temperatureLimitF: 41, temperatureOutOfRange: false, checks: { ...TICKED, docCoa: false } as Record<string, boolean>, uncheckedCount: 1, poStatus: "partial",
    explanation: "COA by email.", notes: "Half now.", needsAttention: true, attachments: 3, submittedByName: "Hugo Ayala", submittedAt: "2026-12-01T22:05:00.000Z", correctedAt: "2026-12-02T17:00:00.000Z", voidedAt: null, voidReason: null,
  };
  it("34 columns, one per thing asked for, the ten boxes each with a Yes or a No", () => {
    expect(SHIP_COLUMNS).toHaveLength(34);
    expect(new Set(SHIP_COLUMNS.map((c) => c.label)).size).toBe(34);
    const cells = SHIP_COLUMNS.map((c) => csvCell(c.value(ROW)));
    expect(cells).toEqual([
      "SHIP-2026-007", "Submitted", "12/01/2026", "FedEx Freight", "Acme Foods", "INV-1001", "PO-77", "Hugo Ayala", "Refrigerated", "38.5", "41", "No",
      "Yes", "Yes", "Yes", "Yes", "Yes", "No", "Yes", "Yes", "Yes", "Yes",
      "1", "Partial PO Shipped (add detail in Notes)", "COA by email.", "Half now.", "Yes", "3", "Hugo Ayala", "12/01/2026", "2:05 PM", "12/02/2026", "", "",
    ]);
  });
  it("the file starts with the byte order mark and ends each line with CRLF", () => {
    const csv = shipmentsCsv([ROW]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(shipmentsCsv([]).split("\r\n")).toHaveLength(2);
  });
  it("the export link carries the list's filters, without the page number; the file is named with the Pacific date", () => {
    expect(shipExportHref()).toBe("/api/shipping/export");
    expect(shipExportHref({ page: 3 })).toBe("/api/shipping/export");
    expect(shipExportHref({ from: "2026-11-01", to: "2026-11-30", q: "acme foods", carrier: "Old Dominion", status: "void", attention: true, page: 2 }))
      .toBe("/api/shipping/export?from=2026-11-01&to=2026-11-30&q=acme+foods&carrier=Old+Dominion&status=void&attention=1");
    expect(shipExportFileName("2026-12-01")).toBe("shipping-2026-12-01.csv");
  });
});

describe("the database setup of phase 2", () => {
  const all = SHIPPING_PHASE2_SQL.join(";\n");
  it("one new table and its two indexes, every statement repeatable; nothing existing is changed", () => {
    expect(SHIPPING_PHASE2_SQL).toHaveLength(3);
    expect(SHIPPING_PHASE2_SQL.every((s) => /^CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS shipping_attachments/.test(s))).toBe(true);
    expect(all).not.toMatch(/\b(ALTER TABLE|ALTER TYPE|DROP |TRUNCATE|INSERT INTO|DELETE FROM|UPDATE \w+ SET)\b/i);
    expect(all).toContain(`CREATE INDEX IF NOT EXISTS shipping_attachments_record_idx ON shipping_attachments ("recordId", "uploadedAt")`);
    expect(all).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS shipping_attachments_url_key ON shipping_attachments ("fileUrl")`);
    expect(all).not.toMatch(/\bkind\b/);
    // Phase 1 is as it was applied
    expect(SHIPPING_TABLES_SQL).toHaveLength(9);
    expect(SHIPPING_TABLES_SQL.join("\n")).not.toContain("shipping_attachments");
  });
  it("the record is kept while it has files (RESTRICT); a deleted user only clears who uploaded, the stored name stays", () => {
    expect(all).toContain(`FOREIGN KEY ("recordId")     REFERENCES shipping_records(id) ON DELETE RESTRICT ON UPDATE CASCADE`);
    expect(all).toContain(`FOREIGN KEY ("uploadedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE`);
    expect(all).toContain(`"uploadedByName" TEXT NOT NULL DEFAULT ''`);
  });
  it("the Prisma model matches the table, column for column", () => {
    const schema = readFileSync(resolve(__dirname, "../../../prisma/schema.prisma"), "utf8");
    const block = schema.slice(schema.indexOf("model ShippingAttachment {"), schema.indexOf("\n}", schema.indexOf("model ShippingAttachment {")));
    expect(block).toContain('@@map("shipping_attachments")');
    const modelColumns = block.split("\n").map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z]\w*$/.test(w) && w !== "model").sort();
    const sqlColumns = SHIPPING_PHASE2_SQL[0].split("\n").slice(1).map((l) => l.trim()).filter((l) => !l.startsWith("CONSTRAINT") && l !== ")").map((l) => l.split(/\s+/)[0].replace(/"/g, "")).sort();
    expect(modelColumns).toEqual(sqlColumns);
    expect(sqlColumns).toEqual(["description", "fileName", "fileSize", "fileUrl", "id", "mimeType", "pathname", "recordId", "uploadedAt", "uploadedById", "uploadedByName"]);
    expect(block).toMatch(/fileUrl +String +@unique\(map: "shipping_attachments_url_key"\)/);
  });
  it("still no task code and no registry entry", () => {
    for (const file of ["shipping-export.ts", "shipping-pdf.ts", "shipping-server.ts"]) expect(readFileSync(resolve(__dirname, "..", file), "utf8"), file).not.toMatch(/@\/lib\/task|task-form-registry|ruleInstance|taskRule|notify/);
  });
});

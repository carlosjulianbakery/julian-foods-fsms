/**
 * Maintenance Work Orders — the PDF of one work order.
 *
 * The page engine is the Quality area's, used as it is: `wrapText` (lines are broken here, with a generous
 * estimate of each character's width, so no line is ever cut), `paginateBlocks` (a block is never split and
 * a heading never ends a page), the page geometry `Q_PDF` and the `PdfBlock` shape. The three small block
 * builders (section, field, table) and the stylesheet are private to the Quality file, which is not to be
 * modified, so they are repeated here unchanged in behaviour. File contents are never embedded: attachments are listed.
 */
import { ATTACHMENT_TYPES, formatBytes, formatDay, formatMoment, type Change } from "@/lib/quality";
import { Q_PDF, paginateBlocks, pdfContentWidth, wrapText, type PdfBlock, type PdfPage } from "@/lib/quality-pdf";
import {
  WO_ACTION_LABELS, WO_ATTACHMENT_KINDS, WO_PRIORITIES, WO_PRIORITY_HINTS, WO_REPAIRED_BY, WO_REQUEST_TYPES, WO_STATUSES, describeWoChange, formatTime, type WoEventAction,
} from "@/lib/work-orders";

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ── Blocks (the same three builders as the Quality PDF) ─────────────────────────

const section = (title: string): PdfBlock => ({
  kind: "section", height: Q_PDF.sectionHeight, text: title, keepWithNext: true, html: () => `<h2 style="height:${Q_PDF.sectionHeight}px">${esc(title)}</h2>`,
});
const valueWidth = pdfContentWidth * (1 - Q_PDF.labelShare) - 10;

/** A field: its label and its value, one block per line of the value. A long value flows across pages. */
function field(key: string, label: string, value: string | null | undefined): PdfBlock[] {
  const lines = wrapText(value?.trim() ? value : "—", valueWidth, Q_PDF.fieldFont);
  return lines.map((line, i) => {
    const height = Q_PDF.fieldLine + (i === 0 ? Q_PDF.fieldTop : 0);
    return {
      kind: "field" as const, group: `field:${key}`, text: line, height, keepWithNext: i === 0 && lines.length > 1,
      html: (continued: boolean) =>
        `<table class="f${i === 0 ? " first" : ""}" style="height:${height}px" data-field="${esc(key)}"><tr><td class="k">${i === 0 ? esc(label) : continued ? `${esc(label)} (cont.)` : ""}</td><td class="v">${esc(line) || "&nbsp;"}</td></tr></table>`,
    };
  });
}

interface Col { label: string; share: number }
/** A table: its title, its column headings and one block per row. Title and headings are repeated on every page it reaches. */
function table(name: string, title: string, cols: Col[], rows: string[][], empty: string): PdfBlock[] {
  const colgroup = `<colgroup>${cols.map((c) => `<col style="width:${(c.share * 100).toFixed(2)}%"/>`).join("")}</colgroup>`;
  const headHtml = `<table class="t" style="height:${Q_PDF.tableHeadHeight}px" data-table-head="${name}">${colgroup}<tr>${cols.map((c) => `<th>${esc(c.label)}</th>`).join("")}</tr></table>`;
  const headText = cols.map((c) => c.label).join(" | ");
  const out: PdfBlock[] = [section(title)];
  if (rows.length === 0) {
    out.push({ kind: "note", height: Q_PDF.noteHeight, text: empty, html: () => `<p class="note" style="height:${Q_PDF.noteHeight}px">${esc(empty)}</p>` });
    return out;
  }
  out.push({ kind: "tableHead", height: Q_PDF.tableHeadHeight, text: headText, keepWithNext: true, html: () => headHtml });
  const repeat = {
    height: Q_PDF.continuedTitleHeight + Q_PDF.tableHeadHeight, text: `${title} (continued) | ${headText}`,
    html: `<h3 style="height:${Q_PDF.continuedTitleHeight}px" data-continued="${name}">${esc(title)} (continued)</h3>${headHtml}`,
  };
  rows.forEach((cells, r) => {
    const wrapped = cols.map((c, i) => wrapText(cells[i] ?? "", pdfContentWidth * c.share - 10, Q_PDF.tableFont));
    const total = Math.max(...wrapped.map((w) => w.length));
    for (let from = 0; from < total; from += Q_PDF.maxRowLines) {
      const part = wrapped.map((w) => w.slice(from, from + Q_PDF.maxRowLines));
      const lines = Math.max(...part.map((w) => w.length));
      const height = Q_PDF.rowPadding + lines * Q_PDF.tableLine;
      // A row continued from a block above says so in its first column
      if (from > 0 && part[0].length === 0) part[0] = ["(continued)"];
      out.push({
        kind: "row", group: `table:${name}`, repeat, height, text: part.map((w) => w.join(" ")).join(" | "),
        html: () => `<table class="t" style="height:${height}px" data-row="${name}:${r}">${colgroup}<tr>${part.map((w) => `<td>${w.map((l) => `<div class="l">${esc(l) || "&nbsp;"}</div>`).join("")}</td>`).join("")}</tr></table>`,
      });
    }
  });
  return out;
}

// ── The work order ──────────────────────────────────────────────────────────────

export interface WorkOrderPdfInput {
  /** The record as the pages get it: days as YYYY-MM-DD, moments as ISO strings. */
  record: Record<string, unknown>;
  /** User names by id (the person who signed, the person named as "repaired by"). */
  names: Record<string, string>;
  attachments: { kind: string; fileName: string; fileSize: number | null; mimeType: string | null; description: string; uploadedAt: string; uploadedByName: string }[];
  events: { action: string; userName: string; createdAt: string; changes: Change[]; note: string | null }[];
  generatedAt: string;
  generatedBy: string;
}

/** Every block of the work order's PDF, in order. Exported so the layout can be tested. */
export function workOrderPdfBlocks(p: WorkOrderPdfInput): PdfBlock[] {
  const r = p.record;
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const status = s("status");
  const statusLabel = WO_STATUSES[status] ?? status;
  const reference = s("reference");
  const blocks: PdfBlock[] = [];

  const sub1 = `Maintenance Work Order  |  Status: ${statusLabel}  |  Facility: ${s("facility")}  |  Priority: ${WO_PRIORITIES[s("priority")] ?? s("priority")}  |  Due: ${formatDay(s("dueDate"))}`;
  const sub2 = `Requested ${formatMoment(s("requestedAt"))} by ${s("requestedByName") || "—"}  |  Assigned to ${s("assigneeName") || "—"}`;
  blocks.push({
    kind: "title", height: Q_PDF.titleHeight, text: `${reference} | ${sub1} | ${sub2}`,
    html: () => `<div class="title" style="height:${Q_PDF.titleHeight}px"><h1>${esc(reference)} <span class="type">Maintenance Work Order</span> <span class="badge${status === "cancelled" ? " void" : ""}">${esc(statusLabel.toUpperCase())}</span></h1><p class="sub">${esc(sub1)}</p><p class="sub">${esc(sub2)}</p></div>`,
  });

  // The CANCELLED / VOID banner: when, and the reason
  if (status === "cancelled") {
    const who = p.names[s("cancelledById")] ?? "";
    const head = `CANCELLED / VOID — on ${formatMoment(s("cancelledAt"))}${who ? ` by ${who}` : ""}. It is kept for the record.`;
    const reason = wrapText(`Reason: ${s("cancelReason") || "—"}`, pdfContentWidth - 30, Q_PDF.fieldFont, true);
    blocks.push({ kind: "banner", group: "void", height: Q_PDF.bannerHeadHeight, text: head, keepWithNext: true, html: () => `<div class="void head" style="height:${Q_PDF.bannerHeadHeight}px" data-void-banner>${esc(head)}</div>` });
    reason.forEach((line, i) => {
      const height = Q_PDF.fieldLine + (i === reason.length - 1 ? Q_PDF.bannerFoot : 0);
      blocks.push({ kind: "banner", group: "void", height, text: line, html: () => `<div class="void" style="height:${height}px">${esc(line) || "&nbsp;"}</div>` });
    });
  }

  const priority = s("priority");
  const repairedBy = s("repairedByKind") ? `${WO_REPAIRED_BY[s("repairedByKind")] ?? s("repairedByKind")}: ${s("repairedByName") || p.names[s("repairedByUserId")] || "—"}` : "";
  const signer = p.names[s("signedById")] ?? "";
  blocks.push(
    section("Step 1 — Request"),
    ...field("requestedAt", "Date and time (Pacific)", formatMoment(s("requestedAt"))),
    ...field("requestedBy", "Requested by", s("requestedByName")),
    ...field("facility", "Facility", s("facility")),
    ...field("requestType", "Request type", WO_REQUEST_TYPES[s("requestType")] ?? s("requestType")),
    ...field("equipmentName", "Equipment or area", s("equipmentName")),
    ...field("problem", "Description of the problem", s("problem")),
    ...field("priority", "Requested priority", priority ? `${WO_PRIORITIES[priority] ?? priority} (${WO_PRIORITY_HINTS[priority] ?? ""})` : ""),
    ...field("dueDate", "Due date", formatDay(s("dueDate"))),
    ...field("assignee", "Assigned to", s("assigneeName")),
    ...field("status", "Status", statusLabel),
    section("Step 2 — Action"),
    ...field("startDate", "Start date", r.startDate ? formatDay(s("startDate")) : ""),
    ...field("startTime", "Start time", r.startTime ? formatTime(s("startTime")) : ""),
    ...field("stopTime", "Stop time", r.stopTime ? formatTime(s("stopTime")) : ""),
    ...field("repairedBy", "Repaired by", repairedBy),
    ...field("toolsAccounted", "Tools counted, area clean", r.toolsAccounted === true ? "Yes" : r.toolsAccounted === false ? "No" : ""),
    ...field("workDescription", "Description of work", s("workDescription")),
    ...field("completedDate", "Date work completed", r.completedDate ? formatDay(s("completedDate")) : ""),
    // The signature: the name typed, the account that was signed in, and when
    ...field("signatureName", "Complete name (signature)", status === "completed" || r.signedAt ? s("signatureName") : ""),
    ...field("signedBy", "Signed in as", r.signedAt ? signer || "—" : ""),
    ...field("signedAt", "Signed on (Pacific)", r.signedAt ? formatMoment(s("signedAt")) : ""),
  );

  blocks.push(...table(
    "attachments", `Attachments (${p.attachments.length})`,
    [{ label: "File name", share: 0.26 }, { label: "Kind", share: 0.18 }, { label: "Type and size", share: 0.14 }, { label: "Added by", share: 0.2 }, { label: "Added (PT)", share: 0.22 }],
    p.attachments.map((a) => [
      a.description ? `${a.fileName}\n${a.description}` : a.fileName, WO_ATTACHMENT_KINDS[a.kind] ?? a.kind,
      `${ATTACHMENT_TYPES[a.mimeType ?? ""] ?? "File"}${a.fileSize ? ` · ${formatBytes(a.fileSize)}` : ""}`, a.uploadedByName || "—", formatMoment(a.uploadedAt),
    ]),
    "No attachments. (File contents are not included in this document.)",
  ));

  blocks.push(...table(
    "history", `Change log (${p.events.length})`,
    [{ label: "Date and time (PT)", share: 0.2 }, { label: "Person", share: 0.16 }, { label: "Action", share: 0.14 }, { label: "Field: from → to", share: 0.32 }, { label: "Note", share: 0.18 }],
    p.events.map((e) => [
      formatMoment(e.createdAt), e.userName || "Unknown", WO_ACTION_LABELS[e.action as WoEventAction] ?? e.action,
      e.changes.map((c) => describeWoChange(c, p.names)).join("\n") || "—", e.note || "—",
    ]),
    "No changes recorded.",
  ));
  return blocks;
}

export const workOrderPdfPages = (p: WorkOrderPdfInput): PdfPage[] => paginateBlocks(workOrderPdfBlocks(p));

export function buildWorkOrderPdfHtml(p: WorkOrderPdfInput): string {
  const pages = workOrderPdfPages(p);
  const reference = String(p.record.reference ?? "");
  const isVoid = p.record.status === "cancelled";
  const body = pages.map((pg, n) => `
  <div class="page" data-page="${n + 1}">
    ${pg.items.map((i) => i.html).join("\n    ")}
    <p class="footer">Generated ${esc(formatMoment(p.generatedAt))} by ${esc(p.generatedBy || "Unknown")} &nbsp;|&nbsp; ${esc(reference)}${isVoid ? " &nbsp;|&nbsp; CANCELLED / VOID" : ""} &nbsp;|&nbsp; Julian Bakery — Maintenance &nbsp;|&nbsp; Page ${n + 1} of ${pages.length}</p>
  </div>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/>
  <style>
    html, body { margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; color: #111; }
    .page { position: relative; box-sizing: border-box; width: ${Q_PDF.pageWidth}px; height: ${Q_PDF.pageHeight}px; padding: ${Q_PDF.padding}px; overflow: hidden; page-break-after: always; }
    .title { overflow: hidden; }
    h1 { font-size: 20px; line-height: 26px; margin: 0 0 4px; font-family: monospace; }
    h1 .type { font-family: Arial, sans-serif; font-size: 14px; font-weight: 600; color: #374151; }
    .badge { display: inline-block; padding: 0 8px; border-radius: 9999px; font-family: Arial, sans-serif; font-size: 11px; line-height: 18px; font-weight: 700; background: #e5e7eb; color: #111; vertical-align: middle; }
    .badge.void { background: #111; color: #fff; }
    p.sub { font-size: 11px; line-height: 15px; color: #4b5563; margin: 0; white-space: nowrap; }
    h2 { font-size: 13px; line-height: 16px; margin: 0; padding-top: 12px; box-sizing: border-box; text-transform: uppercase; letter-spacing: .03em; overflow: hidden; }
    h3 { font-size: 11px; line-height: 14px; margin: 0; padding-top: 2px; box-sizing: border-box; color: #374151; overflow: hidden; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    table.f td { padding: 0 5px; font-size: ${Q_PDF.fieldFont}px; line-height: ${Q_PDF.fieldLine}px; vertical-align: top; white-space: nowrap; }
    table.f.first td { padding-top: ${Q_PDF.fieldTop - 1}px; border-top: 1px solid #e5e7eb; }
    table.f td.k { width: ${Q_PDF.labelShare * 100}%; font-size: 10px; font-weight: 700; color: #4b5563; }
    table.t th { text-align: left; padding: 0 5px 3px; font-size: 9px; line-height: 11px; color: #6b7280; text-transform: uppercase; border-bottom: 2px solid #d1d5db; vertical-align: bottom; white-space: nowrap; }
    table.t td { padding: 4px 5px; font-size: ${Q_PDF.tableFont}px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
    .l { height: ${Q_PDF.tableLine}px; line-height: ${Q_PDF.tableLine}px; white-space: nowrap; }
    .note { margin: 0; font-size: 11px; line-height: ${Q_PDF.noteHeight}px; color: #6b7280; }
    .void { box-sizing: border-box; padding: 0 12px; font-size: ${Q_PDF.fieldFont}px; line-height: ${Q_PDF.fieldLine}px; font-weight: 700; background: #f3f4f6; border-left: 5px solid #111; white-space: nowrap; }
    .void.head { padding-top: 8px; font-size: 12px; }
    .footer { position: absolute; left: ${Q_PDF.padding}px; right: ${Q_PDF.padding}px; bottom: ${Q_PDF.padding}px; margin: 0; font-size: 9px; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 6px; }
  </style></head><body>${body}
  </body></html>`;
}

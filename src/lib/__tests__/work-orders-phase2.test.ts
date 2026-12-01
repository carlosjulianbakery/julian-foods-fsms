import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import {
  WO_ATTACHMENT_KINDS, WO_ATTACHMENT_MAX_PER_KIND, WO_NOTIFICATION_TYPES, notificationHref, woAttachmentFolder, woAttachmentHref, woAttachmentPathname, woAttachmentProblem,
  woNotificationKey, workOrderCan,
} from "@/lib/work-orders";
import { WORK_ORDER_COLUMNS, parseWorkOrderFilters, workOrderExportFileName, workOrderExportHref, workOrdersCsv, type WorkOrderExportRow } from "@/lib/work-orders-export";
import { buildWorkOrderPdfHtml, workOrderPdfBlocks, workOrderPdfPages, type WorkOrderPdfInput } from "@/lib/work-orders-pdf";
import { WORK_ORDER_PHASE2_SQL, WORK_ORDER_TABLES_SQL } from "@/lib/work-orders-sql";
import { Q_PDF, pdfCapacity, pdfContentWidth, textWidth } from "@/lib/quality-pdf";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES } from "@/lib/quality";
import { CSV_BOM } from "@/lib/quality-export";
import { NotificationType } from "@/generated/prisma";

describe("attachments: the rules", () => {
  const wo = (status: string) => ({ requestedById: "req", assigneeId: "asg", status });
  const who = { admin: { id: "a", role: "ADMIN" }, supervisor: { id: "s", role: "SUPERVISOR" }, requester: { id: "req", role: "EMPLOYEE" }, assignee: { id: "asg", role: "EMPLOYEE" }, other: { id: "x", role: "EMPLOYEE" } };
  const table = (fn: (v: { id: string; role: string }) => boolean) => Object.fromEntries(Object.entries(who).map(([k, v]) => [k, fn(v)]));
  it("photos of the problem: requester, assignee and admin, while open or in progress", () => {
    for (const status of ["open", "in_progress"]) expect(table((v) => workOrderCan.addAttachment(v, wo(status), "problem")), status).toEqual({ admin: true, supervisor: false, requester: true, assignee: true, other: false });
  });
  it("photos of the repair: the assignee and admin, in progress only", () => {
    expect(table((v) => workOrderCan.addAttachment(v, wo("in_progress"), "repair"))).toEqual({ admin: true, supervisor: false, requester: false, assignee: true, other: false });
    expect(table((v) => workOrderCan.addAttachment(v, wo("open"), "repair"))).toEqual({ admin: true, supervisor: false, requester: false, assignee: false, other: false });
  });
  it("Completed or Cancelled: only an admin adds or removes; an unknown kind is nobody's", () => {
    for (const status of ["completed", "cancelled"]) for (const kind of ["problem", "repair"]) {
      expect(table((v) => workOrderCan.addAttachment(v, wo(status), kind)), `${status} ${kind}`).toEqual({ admin: true, supervisor: false, requester: false, assignee: false, other: false });
      expect(workOrderCan.removeAttachment(who.requester, wo(status), { uploadedById: "req" })).toBe(false);
      expect(workOrderCan.removeAttachment(who.admin, wo(status), { uploadedById: "req" })).toBe(true);
    }
    expect(workOrderCan.addAttachment(who.assignee, wo("in_progress"), "evidence")).toBe(false);
  });
  it("removal: the person who added it, or an admin; never someone who can no longer see the work order", () => {
    expect(workOrderCan.removeAttachment(who.requester, wo("open"), { uploadedById: "req" })).toBe(true);
    expect(workOrderCan.removeAttachment(who.assignee, wo("open"), { uploadedById: "req" })).toBe(false);
    expect(workOrderCan.removeAttachment(who.supervisor, wo("open"), { uploadedById: "req" })).toBe(false);
    expect(workOrderCan.removeAttachment(who.admin, wo("open"), { uploadedById: "req" })).toBe(true);
    expect(workOrderCan.removeAttachment(who.other, wo("open"), { uploadedById: "x" })).toBe(false); // uploaded it, then was reassigned away
    expect(workOrderCan.removeAttachment(who.other, wo("open"), { uploadedById: null })).toBe(false);
  });
  it("uses the Quality limits as they are: the same types and 15 MB; ten per kind", () => {
    expect(Object.keys(ATTACHMENT_TYPES).sort()).toEqual(["application/pdf", "image/heic", "image/heif", "image/jpeg", "image/png", "image/webp"]);
    expect(ATTACHMENT_MAX_BYTES).toBe(15 * 1024 * 1024);
    expect(WO_ATTACHMENT_MAX_PER_KIND).toBe(10);
    expect(Object.keys(WO_ATTACHMENT_KINDS)).toEqual(["problem", "repair"]);
    const ok = { kind: "repair", fileName: "a.jpg", fileSize: 10, mimeType: "image/jpeg" };
    expect(woAttachmentProblem(ok, 0)).toBeNull();
    expect(woAttachmentProblem(ok, 9)).toBeNull();
    expect(woAttachmentProblem(ok, 10)).toContain("already has 10 files of that kind");
    expect(woAttachmentProblem({ ...ok, kind: "customer_response" }, 0)).toBe("Choose what the file shows: the problem or the repair.");
    expect(woAttachmentProblem({ ...ok, fileName: "x".repeat(201) }, 0)).toContain("too long");
  });
  it("a file belongs to its own work order's folder in the private store", () => {
    expect(woAttachmentFolder("wo-1")).toBe("work-orders/wo-1/");
    expect(woAttachmentPathname("https://s.private.blob.vercel-storage.com/work-orders/wo-1/problem/a%20b.jpg", "wo-1")).toBe("work-orders/wo-1/problem/a b.jpg");
    for (const url of ["https://s.private.blob.vercel-storage.com/work-orders/wo-10/problem/a.jpg", "https://s.private.blob.vercel-storage.com/quality/incident/wo-1/a.jpg", "https://blob.vercel-storage.com.evil.com/work-orders/wo-1/a.jpg", "http://s.blob.vercel-storage.com/work-orders/wo-1/a.jpg", "", 5, null]) {
      expect(woAttachmentPathname(url, "wo-1"), String(url)).toBeNull();
    }
    expect(woAttachmentHref("wo-1", "att-1")).toBe("/api/work-orders/wo-1/attachments/att-1");
    expect(woAttachmentHref("wo-1", "att-1", true)).toBe("/api/work-orders/wo-1/attachments/att-1?download=1");
  });
});

describe("notifications: the three new kinds", () => {
  it("the generated type list has the five original values unchanged, in order, plus the three new ones", () => {
    // …and, since editing a request was added, WORK_ORDER_UPDATED after them
    expect(Object.keys(NotificationType)).toEqual(["TASK_DUE_SOON", "TASK_DUE_TODAY", "TASK_OVERDUE", "TASK_ESCALATED", "TASK_MISSED", "WORK_ORDER_ASSIGNED", "WORK_ORDER_COMPLETED", "WORK_ORDER_CANCELLED", "WORK_ORDER_UPDATED"]);
    expect([...WO_NOTIFICATION_TYPES]).toEqual(["WORK_ORDER_ASSIGNED", "WORK_ORDER_COMPLETED", "WORK_ORDER_CANCELLED", "WORK_ORDER_UPDATED"]);
    for (const t of WO_NOTIFICATION_TYPES) expect(Object.keys(NotificationType)).toContain(t);
  });
  it("a work order notification links to its work order; every other kind keeps going to the dashboard", () => {
    expect(notificationHref({ type: "WORK_ORDER_ASSIGNED", dedupeKey: woNotificationKey("WORK_ORDER_ASSIGNED", "cmx123abc", "ev9") })).toBe("/dashboard/work-orders/cmx123abc");
    expect(notificationHref({ type: "WORK_ORDER_COMPLETED", dedupeKey: "WORK_ORDER_COMPLETED:cmx123abc:ev10" })).toBe("/dashboard/work-orders/cmx123abc");
    expect(notificationHref({ type: "WORK_ORDER_CANCELLED", dedupeKey: woNotificationKey("WORK_ORDER_CANCELLED", "cmx123abc", "ev11") })).toBe("/dashboard/work-orders/cmx123abc");
    for (const type of ["TASK_DUE_SOON", "TASK_DUE_TODAY", "TASK_OVERDUE", "TASK_ESCALATED", "TASK_MISSED", "SOMETHING_NEW"]) expect(notificationHref({ type, dedupeKey: `${type}:task-1:2026-11-28` }), type).toBeNull();
    // a key that cannot be read still leads somewhere sensible, never outside the work orders area
    expect(notificationHref({ type: "WORK_ORDER_ASSIGNED", dedupeKey: "" })).toBe("/dashboard/work-orders");
    expect(notificationHref({ type: "WORK_ORDER_ASSIGNED" })).toBe("/dashboard/work-orders");
    expect(notificationHref({ type: "WORK_ORDER_ASSIGNED", dedupeKey: "WORK_ORDER_ASSIGNED:../../admin:x" })).toBe("/dashboard/work-orders");
  });
  it("the bell uses that link, and falls back to the dashboard exactly as before", () => {
    const bell = readFileSync(resolve(__dirname, "../../components/layout/NotificationBell.tsx"), "utf8");
    expect(bell).toContain('import { notificationHref } from "@/lib/work-orders";');
    expect(bell).toContain('router.push(notificationHref(n) ?? "/dashboard");');
    expect(bell.match(/router\.push\(/g)).toHaveLength(1);
  });
  it("nothing else in the app lists or switches on the notification kinds: the reminders, the escalation and the crons are untouched", () => {
    const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
    for (const f of ["lib/notify.ts", "lib/task-reminders.ts", "lib/task-escalation.ts", "app/api/notifications/route.ts", "app/api/notifications/read/route.ts", "app/api/cron/sop-review-reminders/route.ts", "app/api/task-instances/[id]/missed/route.ts"]) {
      expect(read(f), f).not.toMatch(/WORK_ORDER|work-orders/);
    }
  });
});

describe("the CSV export: filters and columns", () => {
  it("only the filters that are set travel in the link, and the server reads the same filters back", () => {
    expect(workOrderExportHref()).toBe("/api/work-orders/export");
    expect(workOrderExportHref({ status: "", assignedToMe: false })).toBe("/api/work-orders/export");
    const f = { status: "in_progress", priority: "high", requestType: "facility", facility: "Julian Bakery", assignedToMe: true, requestedByMe: true, showCancelled: true };
    expect(workOrderExportHref(f)).toBe("/api/work-orders/export?status=in_progress&priority=high&requestType=facility&facility=Julian+Bakery&assignedToMe=1&requestedByMe=1&showCancelled=1");
    expect(parseWorkOrderFilters(new URL(`http://x${workOrderExportHref(f)}`).searchParams)).toEqual(f);
  });
  it("anything that is not a known filter is ignored: ids, a viewer, a role", () => {
    expect(parseWorkOrderFilters(new URLSearchParams("ids=a,b&id=a&viewer=carlos&role=ADMIN&all=1&status=open&assignedToMe=yes"))).toEqual({ status: "open" });
    expect(workOrderExportFileName("2026-11-28")).toBe("work-orders-2026-11-28.csv");
  });
  it("uses the Quality cell format: BOM, CRLF, quoting, and a leading apostrophe on =, +, - and @", () => {
    const row: WorkOrderExportRow = {
      reference: "WO-2026-001", facility: "624", requestType: "facility", equipmentName: "=cmd", problem: "+a, \"b\"\nc", priority: "low", status: "cancelled", dueDate: "2026-12-28", overdue: false,
      requestedByName: "-Dash", requestedAt: "2026-11-29T07:30:00Z", assigneeName: "@at", startedAt: null, startDate: null, startTime: null, stopTime: null, repairedByKind: null, repairedByName: "",
      toolsAccounted: null, workDescription: "", completedDate: null, signatureName: "", signedAt: null, cancelledAt: "2026-11-29T08:30:00Z", cancelReason: "Duplicate", problemFiles: 2, repairFiles: 0,
    };
    const csv = workOrdersCsv([row]);
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv.split("\r\n")[0].slice(1)).toBe(WORK_ORDER_COLUMNS.map((c) => c.label).join(","));
    const line = csv.slice(csv.indexOf("\r\n") + 2);
    expect(line).toBe(`WO-2026-001,624,Facility,'=cmd,"'+a, ""b""\nc",Low,Cancelled / Void,12/28/2026,No,'-Dash,11/28/2026,11:30 PM,'@at,,,,,,,,,,,11/29/2026,Duplicate,2,0\r\n`);
    expect(WORK_ORDER_COLUMNS).toHaveLength(27);
  });
});

describe("the PDF", () => {
  const LONG = Array.from({ length: 45 }, (_, i) => `Paragraph ${i + 1}: the mixer was opened, the belt and both pulleys were inspected, the tensioner was found seized and was freed, cleaned and greased before the new belt went on.`).join("\n");
  const event = (i: number, over: Partial<WorkOrderPdfInput["events"][number]> = {}) => ({
    action: "draft_saved", userName: "Hugo Ayala", createdAt: new Date(Date.UTC(2026, 10, 28, 18, 0) - i * 3_600_000).toISOString(),
    changes: [{ field: "workDescription", from: `Note ${i}`, to: `Note ${i + 1}` }], note: null, ...over,
  });
  const file = (i: number, kind = "problem") => ({ kind, fileName: `photo-${i}.jpg`, fileSize: 2_000_000, mimeType: "image/jpeg", description: i % 2 ? "" : "Front view of the guard", uploadedAt: "2026-11-28T18:00:00Z", uploadedByName: "Hugo Ayala" });
  const input = (over: Partial<WorkOrderPdfInput> & { fields?: Record<string, unknown> } = {}): WorkOrderPdfInput => ({
    record: {
      id: "wo-1", reference: "WO-2026-007", facility: "624", requestType: "machinery_equipment", equipmentName: "Spiral mixer 2", problem: "The belt slips under load.", priority: "high", status: "completed",
      dueDate: "2026-11-28", requestedById: "carlos", requestedByName: "Carlos Gomory", requestedAt: "2026-11-28T18:00:00.000Z", assigneeId: "hugo", assigneeName: "Hugo Ayala", startDate: "2026-11-28",
      startTime: "14:05", stopTime: "16:30", repairedByKind: "external", repairedByUserId: null, repairedByName: "ACME Belts & Bearings", toolsAccounted: true, workDescription: "Replaced the belt.",
      completedDate: "2026-11-28", signatureName: "Hugo A. Ayala", signedById: "hugo", signedAt: "2026-11-29T07:30:00.000Z", cancelledAt: null, cancelledById: null, cancelReason: null, ...(over.fields ?? {}),
    },
    names: { hugo: "Hugo Ayala", carlos: "Carlos Gomory" }, attachments: [file(1), file(2, "repair")], events: [event(0, { action: "completed", changes: [{ field: "status", from: "in_progress", to: "completed" }] })],
    generatedAt: "2026-11-29T17:15:00.000Z", generatedBy: "Carlos Gomory", ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== "fields")),
  });
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  /** The layout with the line breaks of wrapped table cells taken out, to read a cell as one sentence. */
  const flatten = (html: string) => html.replace(/<\/div><div class="l">/g, " ");
  /** The rules every layout must keep, whatever the work order holds. */
  function sound(p: WorkOrderPdfInput) {
    const blocks = workOrderPdfBlocks(p);
    const pages = workOrderPdfPages(p);
    for (const pg of pages) {
      expect(pg.used).toBeLessThanOrEqual(pdfCapacity); // nothing is taller than the page: every block is whole on its page
      expect(pg.used).toBe(pg.items.reduce((sum, i) => sum + i.height, 0));
      expect(["section", "tableHead", "repeat"]).not.toContain(pg.items[pg.items.length - 1].kind); // a heading never ends a page
    }
    // every block is on exactly one page, in order: nothing is lost and nothing is cut in two
    expect(pages.flatMap((pg) => pg.items.filter((i) => i.kind !== "repeat").map((i) => i.text))).toEqual(blocks.map((b) => b.text));
    pages.forEach((pg, n) => {
      const first = pg.items[0], previous = n > 0 ? pages[n - 1].items[pages[n - 1].items.length - 1] : null;
      if (previous && first.kind !== "repeat" && first.group?.startsWith("table:") && previous.group === first.group) throw new Error("a table went on to a new page without its heading");
    });
    return { blocks, pages };
  }

  it("a short work order: one page, the sections in order, status and due date, Pacific dates and 12-hour times", () => {
    const p = input();
    expect(sound(p).pages).toHaveLength(1);
    const html = buildWorkOrderPdfHtml(p);
    const order = ["WO-2026-007", "Maintenance Work Order", "COMPLETED", ">Step 1 — Request<", ">Step 2 — Action<", ">Attachments (2)<", ">Change log (1)<", "Generated "];
    const at = order.map((x) => html.indexOf(x, html.indexOf("<body>")));
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html).toContain("Maintenance Work Order  |  Status: Completed  |  Facility: 624  |  Priority: High  |  Due: 11/28/2026");
    for (const [label, value] of [
      ["Date and time (Pacific)", "11/28/2026, 10:00 AM PT"], ["Requested by", "Carlos Gomory"], ["Request type", "Machinery / Equipment"], ["Equipment or area", "Spiral mixer 2"],
      ["Description of the problem", "The belt slips under load."], ["Requested priority", "High (same day)"], ["Due date", "11/28/2026"], ["Assigned to", "Hugo Ayala"], ["Status", "Completed"],
      ["Start date", "11/28/2026"], ["Start time", "2:05 PM"], ["Stop time", "4:30 PM"], ["Repaired by", "External: ACME Belts &amp; Bearings"], ["Tools counted, area clean", "Yes"],
      ["Description of work", "Replaced the belt."], ["Date work completed", "11/28/2026"],
    ]) expect(html, label).toContain(`<td class="k">${label}</td><td class="v">${value}</td>`);
    expect(html).toContain("Generated 11/29/2026, 9:15 AM PT by Carlos Gomory");
    expect(html).toContain("Page 1 of 1");
    expect(html).not.toContain("data-void-banner");
  });
  it("the signature: the name typed, the account that was signed in, and when (Pacific)", () => {
    const html = buildWorkOrderPdfHtml(input());
    expect(html).toContain('<td class="k">Complete name (signature)</td><td class="v">Hugo A. Ayala</td>');
    expect(html).toContain('<td class="k">Signed in as</td><td class="v">Hugo Ayala</td>');
    expect(html).toContain('<td class="k">Signed on (Pacific)</td><td class="v">11/28/2026, 11:30 PM PT</td>'); // 07:30 UTC on the 29th
    // not signed yet: the three lines are empty, and a suggested name is not shown as a signature
    const open = buildWorkOrderPdfHtml(input({ fields: { status: "in_progress", signatureName: "", signedById: null, signedAt: null, toolsAccounted: false, completedDate: null } }));
    for (const label of ["Complete name (signature)", "Signed in as", "Signed on (Pacific)", "Date work completed"]) expect(open, label).toContain(`<td class="k">${label}</td><td class="v">—</td>`);
    expect(open).toContain('<td class="k">Tools counted, area clean</td><td class="v">No</td>');
  });
  it("the attachment list: names, kind, type and size, who added them and when; file contents are never embedded", () => {
    const html = buildWorkOrderPdfHtml(input()).replace(/<\/div><div class="l">/g, " ");
    for (const heading of ["File name", "Kind", "Type and size", "Added by", "Added (PT)"]) expect(html).toContain(`<th>${heading}</th>`);
    for (const piece of ["photo-1.jpg", "photo-2.jpg Front view of the guard", "Photos of the problem", "Photos of the repair", "JPEG · 1.9 MB", "Hugo Ayala", "11/28/2026, 10:00 AM PT"]) expect(html, piece).toContain(piece);
    for (const never of ["blob.vercel-storage", "<img", "data:image", "/api/work-orders/"]) expect(html).not.toContain(never);
    expect(buildWorkOrderPdfHtml(input({ attachments: [] }))).toContain("No attachments. (File contents are not included in this document.)");
  });
  it("the change log table: date and time, person, action, field: from → to, note", () => {
    const html = flatten(buildWorkOrderPdfHtml(input({ events: [event(0, { action: "reassigned", userName: "Carlos Gomory", changes: [{ field: "assignee", from: "Ivan Diaz", to: "Hugo Ayala" }, { field: "status", from: "in_progress", to: "open" }] }), event(1, { action: "cancelled", note: "Duplicate request", changes: [] })] })));
    for (const heading of ["Date and time (PT)", "Person", "Action", "Field: from → to", "Note"]) expect(html).toContain(`<th>${heading}</th>`);
    for (const piece of ['<div class="l">11/28/2026, 10:00 AM PT</div>', '<div class="l">Reassigned</div>', "Assigned to: Ivan Diaz → Hugo Ayala", "Status: In progress → Open", "Cancelled / voided", "Duplicate request"]) expect(html, piece).toContain(piece);
  });
  it("long text never has a line cut: each line is its own block, the label is repeated with (cont.) on the next page", () => {
    const p = input({ fields: { problem: LONG, workDescription: LONG } });
    const { blocks, pages } = sound(p);
    const lines = blocks.filter((b) => b.group === "field:workDescription");
    expect(lines.length).toBeGreaterThan(80);
    expect(lines.map((b) => b.text).join(" ").replace(/\s+/g, " ")).toBe(LONG.replace(/\s+/g, " "));
    for (const b of lines) expect(textWidth(b.text, Q_PDF.fieldFont)).toBeLessThanOrEqual(pdfContentWidth * (1 - Q_PDF.labelShare) - 10);
    expect(pages.length).toBeGreaterThan(3);
    const html = buildWorkOrderPdfHtml(p);
    const starts = pages.slice(1).filter((pg) => pg.items[0].group === "field:problem").length;
    expect(starts).toBeGreaterThan(0);
    expect(count(html, '<td class="k">Description of the problem (cont.)</td>')).toBe(starts);
    expect(count(html, 'class="page"')).toBe(pages.length);
  });
  it("many history rows and files never have a row cut: each row is one whole block, and the table heading repeats on every page it reaches", () => {
    const p = input({ events: Array.from({ length: 150 }, (_, i) => event(i, i % 8 === 0 ? { note: "Saved from the phone on the floor, by the mixer." } : {})), attachments: Array.from({ length: 20 }, (_, i) => file(i, i < 10 ? "problem" : "repair")) });
    const { blocks, pages } = sound(p);
    const html = buildWorkOrderPdfHtml(p);
    expect(blocks.filter((b) => b.group === "table:history")).toHaveLength(150);
    expect(blocks.filter((b) => b.group === "table:attachments")).toHaveLength(20);
    for (let r = 0; r < 150; r++) expect(count(html, `data-row="history:${r}"`)).toBe(1);
    for (const b of blocks.filter((x) => x.kind === "row")) expect(b.html(false)).toContain(`style="height:${b.height}px"`);
    const historyPages = pages.filter((pg) => pg.items.some((i) => i.group === "table:history" && i.kind === "row"));
    expect(historyPages.length).toBeGreaterThan(3);
    for (const pg of historyPages.slice(1)) { expect(pg.items[0].kind).toBe("repeat"); expect(pg.items[0].text).toContain("Change log (150) (continued)"); }
    expect(count(html, 'data-table-head="history"')).toBe(historyPages.length);
    expect(count(html, 'data-continued="history">Change log (150) (continued)</h3>')).toBe(historyPages.length - 1);
    pages.forEach((_, n) => expect(html).toContain(`Page ${n + 1} of ${pages.length}`));
  });
  it("a row too tall for a page is continued at a line boundary", () => {
    const big = "The whole description was rewritten after the second visit. ".repeat(90);
    const { blocks } = sound(input({ events: [event(0, { changes: [{ field: "workDescription", from: big, to: `${big} Final.` }] })] }));
    const rows = blocks.filter((b) => b.group === "table:history");
    expect(rows.length).toBeGreaterThan(3);
    for (const b of rows) expect(b.height).toBeLessThanOrEqual(Q_PDF.rowPadding + Q_PDF.maxRowLines * Q_PDF.tableLine);
  });
  it("a cancelled work order: the CANCELLED / VOID banner under the title with who, when and the reason, and on every page's footer", () => {
    const p = input({ names: { carlos: "Carlos Gomory" }, fields: { status: "cancelled", cancelledAt: "2026-11-29T01:30:00.000Z", cancelledById: "carlos", cancelReason: "Entered twice by mistake: the same request is WO-2026-006.", problem: LONG } });
    const { pages } = sound(p);
    const html = buildWorkOrderPdfHtml(p);
    expect(html).toContain("data-void-banner>CANCELLED / VOID — on 11/28/2026, 5:30 PM PT by Carlos Gomory. It is kept for the record.</div>");
    expect(html).toContain("Reason: Entered twice by mistake: the same request is WO-2026-006.");
    expect(html.indexOf("data-void-banner")).toBeLessThan(html.indexOf(">Step 1 — Request<"));
    expect(html).toContain('<span class="badge void">CANCELLED / VOID</span>');
    expect(pages.length).toBeGreaterThan(1);
    expect(count(html, "&nbsp;|&nbsp; CANCELLED / VOID &nbsp;|&nbsp;")).toBe(pages.length);
    sound(input({ fields: { status: "cancelled", cancelledAt: "2026-11-29T01:30:00.000Z", cancelReason: LONG } })); // a very long reason flows like any text
  });
  it("what people typed is shown as text, never run as HTML; every label fits its column", () => {
    const html = buildWorkOrderPdfHtml(input({ fields: { problem: '<script>alert("x")</script>', equipmentName: "<img src=x>" } }));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    const labels = Array.from(html.matchAll(/<td class="k">([^<]+)<\/td>/g)).map((m) => m[1]);
    expect(labels.length).toBeGreaterThan(18);
    for (const label of labels) expect(textWidth(`${label} (cont.)`, 10, true), label).toBeLessThanOrEqual(pdfContentWidth * Q_PDF.labelShare - 10);
  });
  it("the Quality PDF engine is used as it is: its file is not changed, and the work order builder is written with real characters", () => {
    const src = readFileSync(resolve(__dirname, "../work-orders-pdf.ts"), "utf8");
    expect(src).toContain('import { Q_PDF, paginateBlocks, pdfContentWidth, wrapText, type PdfBlock, type PdfPage } from "@/lib/quality-pdf";');
    expect(src).not.toMatch(/\\u[0-9a-fA-F{]/);
    expect(src).not.toMatch(/function (wrapText|paginateBlocks|charWidth|textWidth)\b/); // not re-implemented
  });
});

describe("the database statements of phase 2", () => {
  const all = WORK_ORDER_PHASE2_SQL.join(";\n");
  it("one new table with its indexes and foreign keys, and three values added to the existing notification type; nothing else", () => {
    expect(WORK_ORDER_PHASE2_SQL).toHaveLength(6);
    expect(WORK_ORDER_PHASE2_SQL.slice(0, 3).every((s) => /^CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS work_order_attachments/.test(s))).toBe(true);
    expect(WORK_ORDER_PHASE2_SQL.slice(3)).toEqual([`ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_ASSIGNED'`, `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_COMPLETED'`, `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_CANCELLED'`]);
    expect(all.replace(/ON (DELETE|UPDATE) (SET NULL|CASCADE|RESTRICT)/g, "").replace(/ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS '\w+'/g, "")).not.toMatch(/\b(ALTER|DROP|TRUNCATE|DELETE|UPDATE|INSERT|TRIGGER|RENAME)\b/);
    expect(all).toContain(`FOREIGN KEY ("workOrderId")  REFERENCES work_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE`);
    expect(all).toContain(`FOREIGN KEY ("uploadedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE`);
    expect(all).toContain(`CREATE INDEX IF NOT EXISTS work_order_attachments_order_idx ON work_order_attachments ("workOrderId", kind)`);
    expect(all).toContain(`CREATE UNIQUE INDEX IF NOT EXISTS work_order_attachments_url_key ON work_order_attachments ("fileUrl")`);
  });
  it("the phase 1 statements are exactly as they were applied", () => {
    expect(WORK_ORDER_TABLES_SQL).toHaveLength(11);
    expect(WORK_ORDER_TABLES_SQL.join("\n")).not.toContain("work_order_attachments");
  });
});

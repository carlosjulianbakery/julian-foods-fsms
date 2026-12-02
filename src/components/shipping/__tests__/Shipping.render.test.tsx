/** Shipping Form: what the screens show (rendered to HTML, no browser). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ session: null as null | { user: { id: string; name: string; role: string; email: string } }, pathname: "/dashboard" }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: state.session, status: state.session ? "authenticated" : "unauthenticated" }), signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { Sidebar } from "@/components/layout/Sidebar";
import { DashboardShell } from "@/components/layout/DashboardShell";
import { ShipmentForm, type ShipmentFormProps } from "@/components/shipping/ShipmentForm";
import { ShipmentRecord, type ShipmentRecordProps } from "@/components/shipping/ShipmentRecord";
import { ShipmentsList, type ShipmentsListData } from "@/components/shipping/ShipmentsList";
import { CarrierEditor } from "@/components/shipping/CarrierEditor";
import { ShippingHome } from "@/app/(dashboard)/dashboard/shipping/ShippingHome";
import { CHECK_FIELDS, formValues, type ShipmentRow } from "@/lib/shipping";

const noop = () => {};
const count = (html: string, needle: string) => html.split(needle).length - 1;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
beforeEach(() => { state.session = null; state.pathname = "/dashboard"; });

const TICKED = Object.fromEntries(CHECK_FIELDS.map((f) => [f, true]));
const RECORD: Record<string, unknown> = {
  id: "s1", reference: "SHIP-2026-007", status: "submitted", dateShipped: "2026-12-01", carrierId: null, carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77",
  employeeName: "Hugo Ayala", notes: "", ...TICKED, transportType: "room_temperature", temperatureF: null, temperatureUnit: "F", temperatureLimitF: null, temperatureOutOfRange: false, poStatus: "full", uncheckedCount: 0,
  explanation: "", needsAttention: false, createdByName: "Hugo Ayala", createdAt: "2026-12-01T18:00:00.000Z", submittedByName: "Hugo Ayala", submittedAt: "2026-12-01T22:05:00.000Z", updatedAt: "2026-12-01T22:05:00.000Z",
};

describe("navigation: one Shipping entry for every role", () => {
  const LINK = 'href="/dashboard/shipping"';
  const as = (role: string | null) => { state.session = role ? { user: { id: "u1", name: "Someone", role, email: "someone@example.com" } } : null; };
  it.each(["ADMIN", "SUPERVISOR", "EMPLOYEE"])("%s sees it once, in the sidebar and in the phone drawer", (role) => {
    as(role);
    for (const html of [renderToStaticMarkup(<Sidebar />), renderToStaticMarkup(<DashboardShell><p>page</p></DashboardShell>)]) expect(count(html, LINK)).toBe(1);
  });
  it("it sits in Forms, under Company-wide, between Batch Sheet and Receiving, and is not under /dashboard/admin", () => {
    as("ADMIN");
    const html = renderToStaticMarkup(<Sidebar />);
    const top = html.slice(html.indexOf("<nav"), html.indexOf("uppercase tracking-wider"));
    expect(top).not.toContain(LINK); // no longer in the top, untitled group
    const companyWide = html.slice(html.indexOf('data-forms-group="company-wide"'), html.indexOf(">Logs<"));
    const labels = Array.from(companyWide.matchAll(/<span class="flex-1 font-mono text-\[13px\]">([^<]+)<\/span>/g)).map((m) => m[1].replace(/&amp;/g, "&"));
    expect(labels).toEqual(["Batch Sheet", "Shipping", "Receiving"]);
    expect(html).not.toContain("/dashboard/admin/shipping");
  });
  it("nobody signed in: no entry", () => {
    as(null);
    expect(renderToStaticMarkup(<Sidebar />)).not.toContain(LINK);
  });
  it("it is highlighted on the log, a shipment and the carrier list — and Work Orders is not", () => {
    as("SUPERVISOR");
    const classOf = (html: string, href: string) => html.slice(html.lastIndexOf("<a", html.indexOf(href)), html.indexOf("</a>", html.indexOf(href))).match(/class="([^"]*)"/)![1];
    for (const path of ["/dashboard/shipping", "/dashboard/shipping/abc", "/dashboard/shipping/carriers"]) {
      state.pathname = path;
      const html = renderToStaticMarkup(<Sidebar />);
      expect(classOf(html, LINK), path).not.toBe(classOf(html, 'href="/dashboard/work-orders"'));
    }
    state.pathname = "/dashboard/work-orders";
    const html = renderToStaticMarkup(<Sidebar />);
    expect(classOf(html, LINK)).not.toBe(classOf(html, 'href="/dashboard/work-orders"'));
  });
});

describe("the form while a shipment is a draft", () => {
  const props = (over: Partial<ShipmentFormProps> = {}, values: Record<string, unknown> = {}): ShipmentFormProps => ({
    values: formValues({ dateShipped: "2026-12-01", employeeName: "Hugo Ayala", ...values }), onChange: noop, carriers: [{ id: "c1", name: "Old Dominion" }], customers: ["Acme Foods", "Zeta Market"], today: "2026-12-01",
    createdByName: "Hugo Ayala", createdAt: "2026-12-01T18:00:00.000Z", duplicates: [], canDiscard: true, onSubmit: noop, onDiscard: noop, ...over,
  });
  const render = (over: Partial<ShipmentFormProps> = {}, values: Record<string, unknown> = {}) => renderToStaticMarkup(<ShipmentForm {...props(over, values)} />);

  it("has every field of the paper form, and no facility anywhere", () => {
    const html = render();
    const t = text(html);
    for (const label of ["Date shipped", "Freight carrier", "Customer name", "Customer invoice #", "Customer PO # (optional)", "Employee name", "Notes", "Vehicle inspection", "Transport type", "Attached documentation", "PO shipment status"]) expect(t, label).toContain(label);
    expect(count(html, "data-check=")).toBe(10);
    expect(t).toContain("Product approved for release by Production Manager (if product is stored in 3021, proceed to mark as Released)");
    for (const v of ["refrigerated", "frozen", "room_temperature"]) expect(html).toContain(`data-transport="${v}"`);
    expect(html).toContain('data-po="full"');
    expect(html).toContain('data-po="partial"');
    expect(t).not.toMatch(/facility/i);
    expect(t).not.toMatch(/Pictures/i); // photos come with Phase 2
    expect(html).toContain('value="12/01/2026"');
    expect(html).toMatch(/data-field="employeeName"[^>]*|value="Hugo Ayala"/);
  });

  it("a 'Mark all OK' button on the vehicle section and on the documentation section", () => {
    const html = render();
    expect(html).toContain('data-mark-all="vehicle"');
    expect(html).toContain('data-mark-all="documents"');
    expect(count(html, "Mark all OK")).toBe(2);
  });

  it("the carrier: the list plus 'Other', which shows a box to type the name", () => {
    const html = render();
    expect(html).toContain(">Old Dominion</option>");
    expect(html).toContain("Other (type the name)");
    expect(html).not.toContain('data-field="carrierName"');
    expect(render({}, { carrierName: "Local courier" })).toContain('data-field="carrierName"');
    // With an empty list there is still "Other", so a shipment is never stuck
    expect(render({ carriers: [] })).toContain("Other (type the name)");
  });

  it("customer names of earlier shipments are suggested", () => {
    const html = render();
    expect(html).toMatch(/<datalist[^>]*data-suggestions[^>]*><option value="Acme Foods"><\/option><option value="Zeta Market"><\/option><\/datalist>/);
  });

  it("the temperature box appears for Refrigerated and Frozen with the limit shown, and not for Room Temperature", () => {
    expect(render()).not.toContain('data-field="temperatureF"');
    const cold = render({}, { transportType: "refrigerated", temperatureF: 38 });
    expect(cold).toContain('data-field="temperatureF"');
    expect(cold).toContain('data-limit="41"');
    expect(text(cold)).toContain("Limit: 41°F or below (FDA Food Code cold holding)");
    expect(cold).not.toContain('data-warning="temperature"');
    expect(render({}, { transportType: "frozen" })).toContain('data-limit="0"');
    const room = render({}, { transportType: "room_temperature" });
    expect(room).not.toContain('data-field="temperatureF"');
    expect(room).toContain("data-no-reading");
  });

  it("a reading above the limit is a warning, not a block; text that is not a number says so", () => {
    const hot = render({}, { transportType: "refrigerated", temperatureF: 41.1 });
    expect(hot).toContain('data-warning="temperature"');
    expect(text(hot)).toContain("41.1°F is above the limit of 41°F. This is a warning");
    expect(render({}, { transportType: "refrigerated", temperatureF: 41 })).not.toContain('data-warning="temperature"');
    const junk = renderToStaticMarkup(<ShipmentForm {...props()} values={{ ...formValues({ transportType: "frozen" }), temperatureF: "cold" }} />);
    expect(junk).toContain('data-problem-inline="temperatureF"');
  });

  it("the explanation box shows only when a box is not ticked or the temperature is out of range", () => {
    const complete = { ...RECORD, status: "draft", reference: null };
    expect(render({}, complete)).not.toContain("data-explanation");
    expect(render({}, { ...complete, docCoa: false })).toContain("data-explanation");
    expect(text(render({}, { ...complete, docCoa: false }))).toContain("1 box is not ticked");
    expect(render({}, { ...complete, transportType: "frozen", temperatureF: 4 })).toContain("data-explanation");
    // A partial PO asks for Notes, not for the explanation
    const partial = render({}, { ...complete, poStatus: "partial" });
    expect(partial).not.toContain("data-explanation");
    expect(text(partial)).toContain("Notes (required for a partial PO");
  });

  it("lists what is missing and keeps Submit off until nothing is; a complete shipment can be submitted", () => {
    const empty = render();
    expect(empty).toMatch(/data-missing="6"/);
    for (const f of ["carrierName", "customerName", "invoiceNumber", "transportType", "poStatus", "explanation"]) expect(empty).toContain(`data-missing-field="${f}"`);
    expect(empty).toMatch(/<button[^>]*disabled=""[^>]*data-action="submit"/);
    const complete = render({}, { ...RECORD, status: "draft", reference: null });
    expect(complete).not.toContain("data-missing=");
    expect(complete).not.toMatch(/<button[^>]*disabled=""[^>]*data-action="submit"/);
    expect(render({}, { ...RECORD, dateShipped: "2026-12-02" })).toContain('data-problem-inline="dateShipped"');
  });

  it("shows the save state, the duplicate-invoice warning and what the server refused", () => {
    expect(text(render())).toContain("Changes are saved as you go.");
    expect(render({ saveText: "Saved" })).toMatch(/data-save-state[^>]*>Saved</);
    const dup = render({ duplicates: [{ id: "s9", reference: "SHIP-2026-003", status: "submitted", dateShipped: "2026-11-28", customerName: "Acme Foods" }, { id: "d2", reference: null, status: "draft", dateShipped: "2026-12-01", customerName: "" }] }, { invoiceNumber: "INV-1001" });
    expect(dup).toContain('data-warning="duplicate-invoice"');
    expect(text(dup)).toContain("Invoice INV-1001 is also on 2 other shipments. This is only a warning.");
    expect(text(dup)).toContain("SHIP-2026-003 · shipped 11/28/2026 · Acme Foods");
    expect(text(dup)).toContain("Draft · shipped 12/01/2026 · not submitted yet");
    expect(dup).toContain('href="/dashboard/shipping/s9"');
    expect(render({ error: "Some fields need attention.", problems: [{ field: "notes", message: "Notes: a partial PO needs the detail." }] })).toContain('data-problem="notes"');
  });

  it("Discard asks first, and is offered only to who may discard", () => {
    expect(render()).toContain('data-action="discard"');
    expect(render()).not.toContain("data-confirm-discard");
    const asking = render({ initialConfirmDiscard: true });
    expect(asking).toContain("data-confirm-discard");
    expect(text(asking)).toContain("Discard this draft? It is deleted and cannot be brought back.");
    expect(render({ canDiscard: false })).not.toContain('data-action="discard"');
  });
});

describe("a submitted shipment", () => {
  const props = (over: Partial<ShipmentRecordProps> = {}, record: Record<string, unknown> = {}): ShipmentRecordProps => ({
    record: { ...RECORD, ...record }, events: [], duplicates: [], can: { correct: false, void: false }, carriers: [], customers: [], today: "2026-12-01", onCorrect: noop, onVoid: noop, ...over,
  });
  const render = (over: Partial<ShipmentRecordProps> = {}, record: Record<string, unknown> = {}) => renderToStaticMarkup(<ShipmentRecord {...props(over, record)} />);

  it("is read-only: the values, who submitted it and when (Pacific, 12-hour), and no field to type in", () => {
    const html = render();
    const t = text(html);
    expect(t).toContain("SHIP-2026-007");
    expect(t).toContain("Submitted 12/01/2026, 2:05 PM PT by Hugo Ayala. This record is locked.");
    for (const v of ["12/01/2026", "FedEx Freight", "Acme Foods", "INV-1001", "PO-77", "Room Temperature", "No reading (Room Temperature)", "Full PO Shipped"]) expect(t, v).toContain(v);
    expect(count(html, 'data-ticked="true"')).toBe(10);
    expect(html).not.toMatch(/<input|<textarea|<select/);
    expect(html).not.toContain('data-section="admin"');
    expect(html).not.toContain("data-flag=");
  });

  it("shows what was not ticked, the temperature against its limit, the explanation and the flags", () => {
    const html = render({}, { docCoa: false, vehicleInsectFree: false, uncheckedCount: 2, transportType: "refrigerated", temperatureF: 44.5, temperatureLimitF: 41, temperatureOutOfRange: true, poStatus: "partial", notes: "6 of 10 pallets.", explanation: "COA by email; reefer just started.", needsAttention: true });
    expect(count(html, 'data-ticked="false"')).toBe(2);
    expect(html).toMatch(/data-check="docCoa" data-ticked="false"/);
    expect(text(html)).toContain("44.5°F · limit 41°F");
    expect(html).toContain('data-warning="temperature"');
    expect(text(html)).toContain("COA by email; reefer just started.");
    for (const f of ["unchecked", "partial", "temperature"]) expect(html).toContain(`data-flag="${f}"`);
  });

  it("the admin actions are shown only to who may use them, and each asks for a reason", () => {
    expect(render({ can: { correct: true, void: true } })).toContain('data-action="correct"');
    expect(render({ can: { correct: true, void: true } })).toContain('data-action="void"');
    const voiding = render({ can: { correct: true, void: true }, initialPanel: "void" });
    expect(voiding).toContain('data-panel="void"');
    expect(text(voiding)).toContain("Reason (required, kept in the change log)");
    const correcting = render({ can: { correct: true, void: true }, initialPanel: "correct" });
    expect(correcting).toContain('data-panel="correct"');
    expect(correcting).toContain('data-fields="shipment"');
    expect(text(correcting)).toContain("Reason for the correction (required)");
    expect(correcting).toMatch(/<button[^>]*disabled=""[^>]*data-action="save-correction"[^>]*>Nothing changed yet/);
    // Without the permission the panel does not open, whatever the page asks for
    expect(render({ initialPanel: "correct" })).not.toContain('data-panel="correct"');
  });

  it("a void shipment says so, with the reason, and offers no action", () => {
    const html = render({ can: { correct: true, void: true } }, { status: "void", voidedAt: "2026-12-03T17:00:00.000Z", voidReason: "Entered twice by mistake" });
    expect(html).toContain('data-banner="void"');
    expect(text(html)).toContain("VOID on 12/03/2026, 9:00 AM PT. Reason: Entered twice by mistake.");
    expect(html).not.toContain('data-section="admin"');
  });

  it("the change log: who, when, what, with old and new values and the reason", () => {
    const html = render({ events: [
      { id: "e2", action: "corrected", userName: "Carlos Gomory", createdAt: "2026-12-02T17:00:00.000Z", note: "Wrong customer name", changes: [{ field: "customerName", from: "Acme Foods", to: "Acme Foods Inc." }, { field: "temperatureF", from: null, to: "44" }, { field: "docCoa", from: true, to: false }] },
      { id: "e1", action: "submitted", userName: "Hugo Ayala", createdAt: "2026-12-01T22:05:00.000Z", note: null, changes: [] },
    ] });
    const t = text(html);
    expect(t).toContain("12/02/2026, 9:00 AM PT · Carlos Gomory · Corrected");
    expect(t).toContain("Wrong customer name");
    expect(t).toContain("Customer name: Acme Foods → Acme Foods Inc.");
    expect(t).toContain("Temperature: (empty) → 44°F");
    expect(t).toContain("COA Included / Extension Letter: Yes → No");
    expect(t).toContain("12/01/2026, 2:05 PM PT · Hugo Ayala · Submitted");
  });
});

describe("the log", () => {
  const row = (over: Partial<ShipmentRow>): ShipmentRow => ({
    id: "s1", reference: "SHIP-2026-007", status: "submitted", dateShipped: "2026-12-01", carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1001", customerPo: "PO-77", employeeName: "Hugo Ayala",
    transportType: "room_temperature", temperatureF: null, temperatureOutOfRange: false, uncheckedCount: 0, poStatus: "full", needsAttention: false, createdById: "hugo", createdByName: "Hugo Ayala",
    createdAt: "2026-12-01T18:00:00.000Z", updatedAt: "2026-12-01T22:05:00.000Z", submittedAt: "2026-12-01T22:05:00.000Z", canDiscard: false, ...over,
  });
  const data = (over: Partial<ShipmentsListData> = {}): ShipmentsListData => ({
    records: [row({}), row({ id: "s2", reference: "SHIP-2026-006", uncheckedCount: 2, poStatus: "partial", temperatureOutOfRange: true, needsAttention: true }), row({ id: "s3", reference: "SHIP-2026-005", status: "void" })],
    drafts: [row({ id: "d1", reference: null, status: "draft", customerName: "", invoiceNumber: "", carrierName: "", createdAt: "2026-11-19T18:00:00.000Z", createdByName: "Ivan Diaz", canDiscard: true }), row({ id: "d2", reference: null, status: "draft", customerName: "Zeta Market", createdByName: "Hugo Ayala" })],
    total: 3, page: 1, pages: 1, pageSize: 50, range: { from: "2026-09-02", to: null, defaultDays: 90, isDefault: true }, today: "2026-12-01", now: "2026-12-01T22:10:00.000Z", ...over,
  });
  const render = (d = data(), extra: Record<string, unknown> = {}) => renderToStaticMarkup(<ShipmentsList data={d} filters={{}} onFilters={noop} carriers={["FedEx Freight", "Old Dominion"]} onOpen={noop} onDiscard={noop} {...extra} />);

  it("the page has a prominent 'New shipment' button", () => {
    const html = renderToStaticMarkup(<ShippingHome />);
    expect(html).toMatch(/<button[^>]*data-new-shipment/);
    expect(text(html)).toContain("New shipment");
  });

  it("drafts are listed apart, with their age, who started them and a Discard button for who may discard", () => {
    const html = render();
    const drafts = html.slice(html.indexOf('data-list="drafts"'), html.indexOf('data-list="shipments"'));
    expect(text(drafts)).toContain("Drafts (2) not submitted yet");
    expect(text(drafts)).toContain("12 days old");
    expect(text(drafts)).toContain("started today");
    expect(text(drafts)).toContain("Started 11/19/2026 by Ivan Diaz");
    expect(text(drafts)).toContain("No customer yet");
    expect(count(drafts, "data-discard=")).toBe(1);
    expect(drafts).toContain('data-discard="d1"');
    expect(drafts).not.toContain("SHIP-");
    const asking = render(data(), { initialConfirm: "d1" });
    expect(asking).toContain('data-confirm-discard="d1"');
  });

  it("each shipment shows its reference, date, customer, invoice, carrier and small flags; a void one is dimmed", () => {
    const html = render();
    const rows = html.slice(html.indexOf('data-list="shipments"'));
    expect(text(rows)).toContain("SHIP-2026-007");
    expect(text(rows)).toContain("Shipped 12/01/2026");
    expect(text(rows)).toContain("Invoice INV-1001 · PO PO-77 · FedEx Freight · Hugo Ayala");
    const flagged = rows.slice(rows.indexOf('data-row="SHIP-2026-006"'), rows.indexOf('data-row="SHIP-2026-005"'));
    expect(text(flagged)).toContain("2 not ticked");
    expect(text(flagged)).toContain("Partial PO");
    expect(text(flagged)).toContain("Temp. out of range");
    expect(count(rows.slice(0, rows.indexOf('data-row="SHIP-2026-006"')), "data-flag=")).toBe(0);
    expect(rows).toMatch(/data-row="SHIP-2026-005" class="[^"]*opacity-60/);
    expect(rows).toContain('data-status="void"');
  });

  it("the filters: search, dates, carrier, status and needs attention; and what range is shown", () => {
    const html = render();
    for (const f of ["q", "carrier", "status", "attention"]) expect(html).toContain(`data-filter="${f}"`);
    expect(text(html)).toContain("Shipped from");
    expect(text(html)).toContain("Shipped to");
    expect(html).toContain(">Old Dominion</option>");
    for (const s of ["Draft", "Submitted", "Void"]) expect(html).toContain(`>${s}</option>`);
    expect(text(html)).toContain("Shipped in the last 90 days (since 09/02/2026). Set the dates to see older shipments.");
    expect(text(render(data({ range: { from: "2026-01-01", to: "2026-03-31", defaultDays: 90, isDefault: false } })))).toContain("Shipped 01/01/2026 to 03/31/2026.");
    expect(text(html)).not.toMatch(/facility/i);
    expect(html).toContain('data-export="shipping"'); // the CSV export arrived with Phase 2
  });

  it("pages, and an empty result", () => {
    expect(render()).not.toContain("data-pages");
    const paged = render(data({ total: 120, page: 2, pages: 3 }));
    expect(text(paged)).toContain("Page 2 of 3 · 120 shipments");
    expect(text(render(data({ records: [], drafts: [], total: 0 })))).toContain("No shipments match. Widen the dates or clear the filters.");
  });
});

describe("the carrier list editor", () => {
  it("starts empty and says what people do meanwhile; carriers are retired, not deleted", () => {
    const empty = renderToStaticMarkup(<CarrierEditor items={[]} onAdd={noop} onRename={noop} onRetire={noop} />);
    expect(text(empty)).toContain("The list is empty. Until it is filled in, people choose Other and type the carrier's name on the shipment.");
    const html = renderToStaticMarkup(<CarrierEditor items={[{ id: "c1", name: "Old Dominion", retiredAt: null }, { id: "c2", name: "Gone Freight", retiredAt: "2026-11-01T00:00:00.000Z" }]} onAdd={noop} onRename={noop} onRetire={noop} initialShowRetired />);
    expect(text(html)).toContain("Carriers (1 in use)");
    expect(text(html)).toContain("Gone Freight (retired)");
    expect(text(html)).toContain("Bring back");
    expect(text(html)).not.toMatch(/delete/i);
    expect(text(html)).not.toMatch(/facility/i);
  });
});

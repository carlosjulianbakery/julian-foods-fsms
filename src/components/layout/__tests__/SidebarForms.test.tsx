/**
 * The left-hand menu: the Forms section and its three sub-groups (Julian Bakery, 624 Facility, Company-wide),
 * and proof that nothing else in the menu moved.
 *
 * The project's tests have no browser: the menu is rendered to HTML (what the server sends and what the
 * browser shows before anyone clicks), and the open/closed logic is tested through the same functions the
 * component calls. No click is simulated here.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import { resolve } from "path";

const state = vi.hoisted(() => ({ session: null as null | { user: { id: string; name: string; role: string; email: string } }, pathname: "/dashboard" }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: state.session, status: state.session ? "authenticated" : "unauthenticated" }), signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import {
  Sidebar, FormsSubGroup, ComingSoonEntry, formsGroups, FORMS_GROUPS_STORAGE_KEY,
  formsGroupOfPath, initialFormsGroupsOpen, expandFormsGroupForPath, applyStoredFormsGroups, toggleFormsGroup,
  readStoredFormsGroups, writeStoredFormsGroups, browserStorage,
} from "@/components/layout/Sidebar";
import { DashboardShell } from "@/components/layout/DashboardShell";

const as = (role: string | null) => { state.session = role ? { user: { id: "u1", name: "Someone", role, email: "someone@example.com" } } : null; };
const menu = (role: string | null, pathname = "/dashboard") => { as(role); state.pathname = pathname; return renderToStaticMarkup(<Sidebar />); };
const unescape = (s: string) => s.replace(/&amp;/g, "&");
beforeEach(() => { state.session = null; state.pathname = "/dashboard"; });

type Entry = { label: string; href: string };
type Tree = { title: string | null; entries?: Entry[]; groups?: { name: string; kind: "collapsible" | "label"; expanded: boolean; hidden: boolean; entries: Entry[] }[] }[];
const linksIn = (html: string): Entry[] =>
  Array.from(html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>.*?<span class="flex-1 font-mono text-\[13px\]">([^<]+)<\/span>/g)).map((m) => ({ label: unescape(m[2]), href: m[1] }));

/** The whole menu as rendered: the untitled top group, then each titled section with its entries (and Forms' sub-groups). */
function tree(html: string): Tree {
  const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
  const parts = nav.split(/<div class="pt-4 pb-1 px-3"><p class="[^"]*uppercase tracking-wider">\s*/);
  const out: Tree = [{ title: null, entries: linksIn(parts[0]) }];
  for (const part of parts.slice(1)) {
    const title = unescape(part.slice(0, part.indexOf("</p>")).trim());
    const body = part.slice(part.indexOf("</p>"));
    if (!body.includes("data-forms-group=")) { out.push({ title, entries: linksIn(body) }); continue; }
    const groups = body.split(/<div data-forms-group="/).slice(1).map((g) => {
      const button = g.match(/<button type="button" data-forms-group-title="true"[^>]*aria-expanded="(true|false)"[^>]*>.*?<span class="[^"]*">([^<]+)<\/span><\/button>/);
      const label = g.match(/<p data-forms-group-title="true"[^>]*>([^<]+)<\/p>/);
      const list = g.match(/<div id="forms-group-[^"]+"( hidden="")?/)!;
      return { name: unescape((button?.[2] ?? label![1]).trim()), kind: button ? ("collapsible" as const) : ("label" as const), expanded: button ? button[1] === "true" : true, hidden: !!list[1], entries: linksIn(g) };
    });
    out.push({ title, groups });
  }
  return out;
}
/** The tree as plain text, the way the menu reads on screen. */
function printed(html: string): string {
  const lines: string[] = [];
  for (const section of tree(html)) {
    lines.push(section.title ?? "(top group, no title)");
    for (const e of section.entries ?? []) lines.push(`  ${e.label}  ${e.href}`);
    for (const g of section.groups ?? []) {
      lines.push(`  ${g.kind === "collapsible" ? (g.expanded ? "▾" : "▸") : "·"} ${g.name}${g.kind === "collapsible" ? (g.expanded ? " (open)" : " (closed)") : " (label, always open)"}`);
      for (const e of g.entries) lines.push(`      ${e.label}  ${e.href}`);
    }
  }
  return lines.join("\n");
}
const formsOf = (html: string) => tree(html).find((s) => s.title === "Forms")!.groups!;
const sectionTitles = (html: string) => tree(html).map((s) => s.title).filter(Boolean);
const allLinks = (html: string) => linksIn(html.slice(html.indexOf("<nav"), html.indexOf("</nav>")));

const JB: Entry[] = [
  { label: "Pre-Op Inspection", href: "/dashboard/supervisor/pre-op" },
  { label: "Daily Cleaning", href: "/dashboard/supervisor/cleaning/daily" },
  { label: "Monthly Cleaning", href: "/dashboard/supervisor/cleaning/monthly" },
];
const F624: Entry[] = [
  { label: "Pre-Op", href: "/dashboard/supervisor/pre-op-624" },
  { label: "Daily Cleaning", href: "/dashboard/supervisor/daily-cleaning-624" },
  { label: "Monthly Cleaning", href: "/dashboard/supervisor/monthly-cleaning-624" },
  { label: "Scales & Thermometers", href: "/dashboard/supervisor/verification-624" },
  { label: "Facilities Checklist", href: "/dashboard/supervisor/facilities-checklist-624" },
  { label: "Foreign Matter Inspection", href: "/dashboard/supervisor/foreign-matter-624" },
];
const COMPANY: Entry[] = [
  { label: "Batch Sheet", href: "/dashboard/supervisor/batch-sheet" },
  { label: "Shipping", href: "/dashboard/shipping" },
  { label: "Receiving", href: "/dashboard/supervisor/receiving" },
];

// The menu exactly as it was before this change (commit e238932), for the sections that must not move.
const UNCHANGED: Record<string, Entry[]> = {
  Logs: [
    { label: "Pre-Op Inspection", href: "/dashboard/logs/pre-op" }, { label: "Lot Traceability", href: "/dashboard/logs/lot-traceability" },
    { label: "Allergen Log", href: "/dashboard/logs/allergen-changeover" }, { label: "Cleaning Log", href: "/dashboard/logs/cleaning" }, { label: "Receiving Log", href: "/dashboard/logs/receiving" },
  ],
  "Inventory & Alerts": [
    { label: "Current Stock", href: "/dashboard/inventory/current" }, { label: "Stock Alerts", href: "/dashboard/inventory/alerts" }, { label: "Movement History", href: "/dashboard/inventory/movements" },
    { label: "Lot Lookup", href: "/dashboard/inventory/lot-lookup" }, { label: "Cycle Count", href: "/dashboard/inventory/cycle-count" },
    { label: "Initial Stock Entry", href: "/dashboard/admin/inventory/initial-stock-entry" }, { label: "Quarantine", href: "/dashboard/admin/quarantine" },
  ],
  Purchasing: [{ label: "Ingredient Forecast", href: "/dashboard/admin/planning/ingredient-forecast" }, { label: "Purchase Orders", href: "/dashboard/admin/purchasing/purchase-orders" }],
  "Planning (Under Construction)": [
    { label: "Demand Forecast", href: "/dashboard/admin/planning/demand-forecast" }, { label: "ShipStation Data", href: "/dashboard/admin/planning/shipstation-data" }, { label: "Distribution Data", href: "/dashboard/admin/planning/distribution-data" },
  ],
  Suppliers: [
    { label: "Suppliers", href: "/supplier-management/suppliers" }, { label: "Materials", href: "/supplier-management/materials" }, { label: "Products", href: "/supplier-management/products" },
    { label: "Doc Requirements", href: "/supplier-management/document-requirements" }, { label: "Supplier Alerts", href: "/supplier-management/alerts" },
  ],
  Compliance: [{ label: "SOP Library", href: "/dashboard/compliance/sops" }],
  Administration: [
    { label: "Users", href: "/dashboard/admin/users" }, { label: "Batch Sheet Templates", href: "/dashboard/admin/batch-sheet-templates" }, { label: "Task Rules", href: "/dashboard/admin/task-rules" },
    { label: "Team Status", href: "/dashboard/admin/team-status" }, { label: "Missed Tasks", href: "/dashboard/admin/missed-tasks" }, { label: "Settings", href: "/admin/settings" },
  ],
};
const SUPERVISOR_INVENTORY = UNCHANGED["Inventory & Alerts"].slice(0, 4);

describe("the menu as rendered (on the Dashboard, nothing chosen yet)", () => {
  it("ADMIN", () => {
    expect(printed(menu("ADMIN"))).toMatchInlineSnapshot(`
      "(top group, no title)
        Dashboard  /dashboard
        R&D  /dashboard/admin/rd/projects
        Quality  /dashboard/admin/quality
        Work Orders  /dashboard/work-orders
      Forms
        ▸ Julian Bakery (closed)
            Pre-Op Inspection  /dashboard/supervisor/pre-op
            Daily Cleaning  /dashboard/supervisor/cleaning/daily
            Monthly Cleaning  /dashboard/supervisor/cleaning/monthly
        ▸ 624 Facility (closed)
            Pre-Op  /dashboard/supervisor/pre-op-624
            Daily Cleaning  /dashboard/supervisor/daily-cleaning-624
            Monthly Cleaning  /dashboard/supervisor/monthly-cleaning-624
            Scales & Thermometers  /dashboard/supervisor/verification-624
            Facilities Checklist  /dashboard/supervisor/facilities-checklist-624
            Foreign Matter Inspection  /dashboard/supervisor/foreign-matter-624
        · Company-wide (label, always open)
            Batch Sheet  /dashboard/supervisor/batch-sheet
            Shipping  /dashboard/shipping
            Receiving  /dashboard/supervisor/receiving
      Logs
        Pre-Op Inspection  /dashboard/logs/pre-op
        Lot Traceability  /dashboard/logs/lot-traceability
        Allergen Log  /dashboard/logs/allergen-changeover
        Cleaning Log  /dashboard/logs/cleaning
        Receiving Log  /dashboard/logs/receiving
      Inventory & Alerts
        Current Stock  /dashboard/inventory/current
        Stock Alerts  /dashboard/inventory/alerts
        Movement History  /dashboard/inventory/movements
        Lot Lookup  /dashboard/inventory/lot-lookup
        Cycle Count  /dashboard/inventory/cycle-count
        Initial Stock Entry  /dashboard/admin/inventory/initial-stock-entry
        Quarantine  /dashboard/admin/quarantine
      Purchasing
        Ingredient Forecast  /dashboard/admin/planning/ingredient-forecast
        Purchase Orders  /dashboard/admin/purchasing/purchase-orders
      Planning (Under Construction)
        Demand Forecast  /dashboard/admin/planning/demand-forecast
        ShipStation Data  /dashboard/admin/planning/shipstation-data
        Distribution Data  /dashboard/admin/planning/distribution-data
      Suppliers
        Suppliers  /supplier-management/suppliers
        Materials  /supplier-management/materials
        Products  /supplier-management/products
        Doc Requirements  /supplier-management/document-requirements
        Supplier Alerts  /supplier-management/alerts
      Compliance
        SOP Library  /dashboard/compliance/sops
      Administration
        Users  /dashboard/admin/users
        Batch Sheet Templates  /dashboard/admin/batch-sheet-templates
        Task Rules  /dashboard/admin/task-rules
        Team Status  /dashboard/admin/team-status
        Missed Tasks  /dashboard/admin/missed-tasks
        Settings  /admin/settings"
    `);
  });
  it("SUPERVISOR", () => {
    expect(printed(menu("SUPERVISOR"))).toMatchInlineSnapshot(`
      "(top group, no title)
        Dashboard  /dashboard
        Work Orders  /dashboard/work-orders
      Forms
        ▸ Julian Bakery (closed)
            Pre-Op Inspection  /dashboard/supervisor/pre-op
            Daily Cleaning  /dashboard/supervisor/cleaning/daily
            Monthly Cleaning  /dashboard/supervisor/cleaning/monthly
        ▸ 624 Facility (closed)
            Pre-Op  /dashboard/supervisor/pre-op-624
            Daily Cleaning  /dashboard/supervisor/daily-cleaning-624
            Monthly Cleaning  /dashboard/supervisor/monthly-cleaning-624
            Scales & Thermometers  /dashboard/supervisor/verification-624
            Facilities Checklist  /dashboard/supervisor/facilities-checklist-624
            Foreign Matter Inspection  /dashboard/supervisor/foreign-matter-624
        · Company-wide (label, always open)
            Batch Sheet  /dashboard/supervisor/batch-sheet
            Shipping  /dashboard/shipping
            Receiving  /dashboard/supervisor/receiving
      Logs
        Pre-Op Inspection  /dashboard/logs/pre-op
        Lot Traceability  /dashboard/logs/lot-traceability
        Allergen Log  /dashboard/logs/allergen-changeover
        Cleaning Log  /dashboard/logs/cleaning
        Receiving Log  /dashboard/logs/receiving
      Inventory & Alerts
        Current Stock  /dashboard/inventory/current
        Stock Alerts  /dashboard/inventory/alerts
        Movement History  /dashboard/inventory/movements
        Lot Lookup  /dashboard/inventory/lot-lookup
      Compliance
        SOP Library  /dashboard/compliance/sops"
    `);
  });
});

describe("the top group and the totals", () => {
  it("top group: ADMIN has Dashboard, R&D, Quality, Work Orders; SUPERVISOR has Dashboard, Work Orders. Shipping left it", () => {
    expect(tree(menu("ADMIN"))[0].entries!.map((e) => e.label)).toEqual(["Dashboard", "R&D", "Quality", "Work Orders"]);
    expect(tree(menu("SUPERVISOR"))[0].entries!.map((e) => e.label)).toEqual(["Dashboard", "Work Orders"]);
  });
  it("ADMIN: 8 titled sections and 45 links; SUPERVISOR: 4 titled sections and 24 links, each link once — the same totals as before the change", () => {
    const admin = menu("ADMIN"), supervisor = menu("SUPERVISOR");
    expect(sectionTitles(admin)).toEqual(["Forms", "Logs", "Inventory & Alerts", "Purchasing", "Planning (Under Construction)", "Suppliers", "Compliance", "Administration"]);
    expect(sectionTitles(supervisor)).toEqual(["Forms", "Logs", "Inventory & Alerts", "Compliance"]);
    expect(allLinks(admin)).toHaveLength(45);
    expect(allLinks(supervisor)).toHaveLength(24);
    // the menu before this change (commit e238932) had the same 45 and 24 pages: nothing was added or lost, Shipping only moved
    const before = { top: ["/dashboard", "/dashboard/admin/rd/projects", "/dashboard/admin/quality", "/dashboard/work-orders", "/dashboard/shipping"], forms: [...JB, ...F624, ...COMPANY].map((e) => e.href).filter((h) => h !== "/dashboard/shipping") };
    const beforeAdmin = [...before.top, ...before.forms, ...Object.values(UNCHANGED).flat().map((e) => e.href)];
    expect(beforeAdmin).toHaveLength(45);
    expect(allLinks(admin).map((l) => l.href).sort()).toEqual([...beforeAdmin].sort());
    const adminOnly = ["/dashboard/admin/rd/projects", "/dashboard/admin/quality", ...UNCHANGED["Inventory & Alerts"].slice(4).map((e) => e.href), ...["Purchasing", "Planning (Under Construction)", "Suppliers", "Administration"].flatMap((t) => UNCHANGED[t].map((e) => e.href))];
    expect(allLinks(supervisor).map((l) => l.href).sort()).toEqual(beforeAdmin.filter((h) => !adminOnly.includes(h)).sort());
    for (const html of [admin, supervisor]) expect(new Set(allLinks(html).map((l) => l.href)).size).toBe(allLinks(html).length);
    // every link of the menu is in the tree: none is lost between sections
    for (const html of [admin, supervisor]) expect(tree(html).flatMap((s) => [...(s.entries ?? []), ...(s.groups ?? []).flatMap((g) => g.entries)])).toEqual(allLinks(html));
  });
  it("counting the untitled top group as well: 9 groups for ADMIN, 5 for SUPERVISOR", () => {
    expect(tree(menu("ADMIN"))).toHaveLength(9);
    expect(tree(menu("SUPERVISOR"))).toHaveLength(5);
  });
  it("the phone drawer shows the same menu (it is the same component)", () => {
    for (const role of ["ADMIN", "SUPERVISOR"]) {
      const alone = printed(menu(role));
      expect(printed(renderToStaticMarkup(<DashboardShell><p>page</p></DashboardShell>))).toBe(alone);
    }
  });
});

describe("the Forms section", () => {
  it.each(["ADMIN", "SUPERVISOR"])("%s: three sub-groups in order, with the entries, labels and pages decided", (role) => {
    const groups = formsOf(menu(role));
    expect(groups.map((g) => [g.name, g.kind])).toEqual([["Julian Bakery", "collapsible"], ["624 Facility", "collapsible"], ["Company-wide", "label"]]);
    expect(groups[0].entries).toEqual(JB);
    expect(groups[1].entries).toEqual(F624);
    expect(groups[2].entries).toEqual(COMPANY);
  });
  it("the 12 pages are the ones the menu opened before: 11 forms and Shipping, no address changed", () => {
    const before = [
      "/dashboard/supervisor/pre-op", "/dashboard/supervisor/pre-op-624", "/dashboard/supervisor/daily-cleaning-624", "/dashboard/supervisor/monthly-cleaning-624", "/dashboard/supervisor/verification-624",
      "/dashboard/supervisor/facilities-checklist-624", "/dashboard/supervisor/foreign-matter-624", "/dashboard/supervisor/batch-sheet", "/dashboard/supervisor/receiving",
      "/dashboard/supervisor/cleaning/daily", "/dashboard/supervisor/cleaning/monthly", "/dashboard/shipping",
    ];
    const now = formsOf(menu("ADMIN")).flatMap((g) => g.entries.map((e) => e.href));
    expect(now).toHaveLength(12);
    expect([...now].sort()).toEqual([...before].sort());
  });
  it("labels: no '624' suffix and no dash left anywhere in Forms; Julian Bakery's three and the company-wide three read as before", () => {
    const labels = formsOf(menu("ADMIN")).flatMap((g) => g.entries.map((e) => e.label));
    for (const label of labels) { expect(label).not.toMatch(/624/); expect(label).not.toMatch(/[—-] /); }
    expect(labels).toEqual(["Pre-Op Inspection", "Daily Cleaning", "Monthly Cleaning", "Pre-Op", "Daily Cleaning", "Monthly Cleaning", "Scales & Thermometers", "Facilities Checklist", "Foreign Matter Inspection", "Batch Sheet", "Shipping", "Receiving"]);
    // nothing in the whole menu still carries the old suffixes
    expect(menu("ADMIN")).not.toMatch(/— 624| - 624/);
  });
  it("Company-wide is a plain label: no button, no chevron, no aria-expanded, and its entries are never hidden", () => {
    for (const path of ["/dashboard", "/dashboard/supervisor/pre-op", "/dashboard/supervisor/pre-op-624", "/dashboard/shipping"]) {
      const html = menu("SUPERVISOR", path);
      const block = html.slice(html.indexOf('data-forms-group="company-wide"'), html.indexOf(">Logs<"));
      expect(block, path).not.toContain("<button");
      expect(block, path).not.toContain("aria-expanded");
      expect(block.slice(0, block.indexOf("<a")), path).not.toContain("<svg"); // no chevron before its first entry
      expect(block, path).not.toContain('hidden=""');
      expect(formsOf(html)[2], path).toMatchObject({ name: "Company-wide", kind: "label", hidden: false });
    }
  });
  it("the two collapsible names are real buttons (Enter and Space work), say whether they are open, name what they control, and are at least 44 px tall", () => {
    const html = menu("ADMIN", "/dashboard/supervisor/pre-op-624");
    const buttons = Array.from(html.matchAll(/<button type="button" data-forms-group-title="true"[^>]*>/g)).map((m) => m[0]);
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('aria-expanded="false"'); expect(buttons[0]).toContain('aria-controls="forms-group-julian-bakery"');
    expect(buttons[1]).toContain('aria-expanded="true"'); expect(buttons[1]).toContain('aria-controls="forms-group-624"');
    for (const b of buttons) { expect(b).toContain("min-h-[44px]"); expect(b).toContain("w-full"); }
    expect(html).toContain('<div id="forms-group-julian-bakery" hidden=""');
    expect(html).toMatch(/<div id="forms-group-624" class=/);
    // the chevron points down (rotated) only on the open one
    const chevrons = Array.from(html.matchAll(/<button type="button" data-forms-group-title="true"[^>]*><svg[^>]*class="([^"]*)"/g)).map((m) => m[1].includes("rotate-90"));
    expect(chevrons).toEqual([false, true]);
  });
  it("a sub-group's name is not a section title: the titled sections are counted as before", () => {
    const html = menu("ADMIN");
    for (const name of ["Julian Bakery", "624 Facility", "Company-wide"]) expect(sectionTitles(html)).not.toContain(name);
    expect(html.match(/uppercase tracking-wider/g)).toHaveLength(8);
  });
  it("someone signed in with a role that sees no forms still gets Shipping, under Forms → Company-wide (as before, everyone signed in sees Shipping)", () => {
    const groups = formsOf(menu("EMPLOYEE"));
    expect(groups.map((g) => [g.name, g.entries.map((e) => e.label)])).toEqual([["Company-wide", ["Shipping"]]]);
  });
  it("nobody signed in: no Shipping entry (as before)", () => {
    expect(menu(null)).not.toContain('href="/dashboard/shipping"');
  });
});

describe("which sub-group is open when a page loads (before any choice is applied)", () => {
  const openOf = (path: string) => Object.fromEntries(formsOf(menu("ADMIN", path)).filter((g) => g.kind === "collapsible").map((g) => [g.name, g.expanded && !g.hidden]));
  it.each([
    ["/dashboard", false, false], ["/dashboard/work-orders", false, false], ["/dashboard/logs/pre-op", false, false], ["/dashboard/admin/task-rules", false, false],
    ["/dashboard/supervisor/pre-op", true, false], ["/dashboard/supervisor/pre-op/records", true, false], ["/dashboard/supervisor/cleaning/daily", true, false], ["/dashboard/supervisor/cleaning/monthly", true, false],
    ["/dashboard/supervisor/pre-op-624", false, true], ["/dashboard/supervisor/daily-cleaning-624", false, true], ["/dashboard/supervisor/monthly-cleaning-624/records", false, true],
    ["/dashboard/supervisor/verification-624", false, true], ["/dashboard/supervisor/facilities-checklist-624", false, true], ["/dashboard/supervisor/foreign-matter-624/records", false, true],
    // a page of the always-open sub-group opens neither of the other two
    ["/dashboard/supervisor/batch-sheet", false, false], ["/dashboard/shipping", false, false], ["/dashboard/shipping/abc", false, false], ["/dashboard/supervisor/receiving", false, false],
  ])("%s → Julian Bakery open: %s, 624 Facility open: %s", (path, jb, f624) => {
    expect(openOf(path)).toEqual({ "Julian Bakery": jb, "624 Facility": f624 });
    expect(initialFormsGroupsOpen(path)).toEqual({ "julian-bakery": jb, "624": f624 });
  });
  it("the current page is highlighted inside its open sub-group, alone, with its arrow", () => {
    const html = menu("SUPERVISOR", "/dashboard/supervisor/daily-cleaning-624");
    const active = Array.from(html.matchAll(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*bg-brand-50[^"]*"|<a[^>]*class="[^"]*bg-brand-50[^"]*"[^>]*href="([^"]+)"/g)).map((m) => m[1] ?? m[2]);
    expect(active).toEqual(["/dashboard/supervisor/daily-cleaning-624"]); // not Julian Bakery's "Daily Cleaning", which has the same label
    const link = html.slice(html.indexOf('href="/dashboard/supervisor/daily-cleaning-624"'), html.indexOf("</a>", html.indexOf('href="/dashboard/supervisor/daily-cleaning-624"')));
    expect(link).toContain("ml-auto text-brand-500");
  });
  it("/pre-op-624 does not open Julian Bakery, and /pre-op does not open 624 Facility", () => {
    expect(formsGroupOfPath("/dashboard/supervisor/pre-op-624")).toBe("624");
    expect(formsGroupOfPath("/dashboard/supervisor/pre-op")).toBe("julian-bakery");
    expect(formsGroupOfPath("/dashboard/supervisor/batch-sheet")).toBeNull();
    expect(formsGroupOfPath("/dashboard")).toBeNull();
  });
});

describe("opening and closing: the functions the menu calls", () => {
  const CLOSED = { "julian-bakery": false, "624": false };
  it("navigating to a page inside a closed sub-group opens it, and leaves the other as it was", () => {
    expect(expandFormsGroupForPath(CLOSED, "/dashboard/supervisor/verification-624")).toEqual({ "julian-bakery": false, "624": true });
    expect(expandFormsGroupForPath({ "julian-bakery": true, "624": false }, "/dashboard/supervisor/pre-op-624")).toEqual({ "julian-bakery": true, "624": true });
    expect(expandFormsGroupForPath(CLOSED, "/dashboard/supervisor/cleaning/daily")).toEqual({ "julian-bakery": true, "624": false });
  });
  it("navigating anywhere else changes nothing: an open sub-group stays open, a closed one stays closed (the very same state object)", () => {
    const open = { "julian-bakery": true, "624": false };
    for (const path of ["/dashboard", "/dashboard/shipping", "/dashboard/supervisor/batch-sheet", "/dashboard/admin/users", "/dashboard/supervisor/pre-op"]) expect(expandFormsGroupForPath(open, path), path).toBe(open);
  });
  it("by hand: any sub-group can be opened or closed, including the one of the current page", () => {
    const onPage = initialFormsGroupsOpen("/dashboard/supervisor/pre-op-624");
    const closedCurrent = toggleFormsGroup(onPage, "624");
    expect(closedCurrent).toEqual({ "julian-bakery": false, "624": false });
    expect(toggleFormsGroup(closedCurrent, "julian-bakery")).toEqual({ "julian-bakery": true, "624": false });
    expect(toggleFormsGroup(toggleFormsGroup(onPage, "624"), "624")).toEqual(onPage);
    expect(onPage).toEqual({ "julian-bakery": false, "624": true }); // the original is not altered
  });
  it("FormsSubGroup shows exactly the state it is given: open or closed, with the entries kept in the page when closed", () => {
    const group = formsGroups[1];
    const render = (open: boolean) => renderToStaticMarkup(<FormsSubGroup group={group} open={open} onToggle={() => {}}><a href="/x">x</a></FormsSubGroup>);
    expect(render(true)).toContain('aria-expanded="true"'); expect(render(true)).not.toContain('hidden=""'); expect(render(true)).toContain("rotate-90");
    expect(render(false)).toContain('aria-expanded="false"'); expect(render(false)).toContain('<div id="forms-group-624" hidden=""'); expect(render(false)).not.toContain("rotate-90");
    expect(render(false)).toContain('href="/x"');
    expect(render(true)).toContain(">624 Facility</span>");
  });
  it("the button calls back with the id of its own sub-group, and nothing else", () => {
    const calls: string[] = [];
    // the element FormsSubGroup returns: its button's onClick is the only handler it has
    const el = FormsSubGroup({ group: formsGroups[0], open: false, onToggle: (id) => calls.push(id), children: null }) as { props: { children: { props: { onClick?: () => void; type?: string } }[] } };
    const button = el.props.children[0];
    expect(button.props.type).toBe("button");
    button.props.onClick!(); button.props.onClick!();
    expect(calls).toEqual(["julian-bakery", "julian-bakery"]);
  });
});

describe("the choice is remembered on the device", () => {
  function memoryStorage(initial: Record<string, string> = {}) {
    const data: Record<string, string> = { ...initial };
    return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v; } };
  }
  it("is saved under one clear key, as plain JSON", () => {
    const storage = memoryStorage();
    expect(FORMS_GROUPS_STORAGE_KEY).toBe("julianFsms.sidebar.formsGroups");
    expect(writeStoredFormsGroups(storage, { "julian-bakery": true })).toBe(true);
    expect(storage.data).toEqual({ "julianFsms.sidebar.formsGroups": '{"julian-bakery":true}' });
  });
  it("a choice made by hand comes back the next time the menu is drawn", () => {
    const storage = memoryStorage();
    // on the Dashboard: open Julian Bakery by hand
    let open = toggleFormsGroup(initialFormsGroupsOpen("/dashboard"), "julian-bakery");
    writeStoredFormsGroups(storage, { "julian-bakery": open["julian-bakery"] });
    // the menu is drawn again (reload): it starts from the page alone, then the stored choice is applied
    open = applyStoredFormsGroups(initialFormsGroupsOpen("/dashboard"), readStoredFormsGroups(storage), "/dashboard");
    expect(open).toEqual({ "julian-bakery": true, "624": false });
    // on another page outside Forms it is still open
    expect(applyStoredFormsGroups(initialFormsGroupsOpen("/dashboard/admin/users"), readStoredFormsGroups(storage), "/dashboard/admin/users")).toEqual({ "julian-bakery": true, "624": false });
    // closing it again is remembered too
    writeStoredFormsGroups(storage, { ...readStoredFormsGroups(storage), "julian-bakery": false, "624": true });
    expect(applyStoredFormsGroups(initialFormsGroupsOpen("/dashboard"), readStoredFormsGroups(storage), "/dashboard")).toEqual({ "julian-bakery": false, "624": true });
  });
  it("a remembered 'closed' never hides the sub-group of the page being opened; it still applies to the other one", () => {
    const stored = { "julian-bakery": true, "624": false };
    const path = "/dashboard/supervisor/foreign-matter-624";
    expect(applyStoredFormsGroups(initialFormsGroupsOpen(path), stored, path)).toEqual({ "julian-bakery": true, "624": true });
    const jbPath = "/dashboard/supervisor/cleaning/monthly";
    expect(applyStoredFormsGroups(initialFormsGroupsOpen(jbPath), { "julian-bakery": false, "624": false }, jbPath)).toEqual({ "julian-bakery": true, "624": false });
  });
  it("nothing remembered: the state from the page alone is kept", () => {
    for (const path of ["/dashboard", "/dashboard/supervisor/pre-op", "/dashboard/supervisor/pre-op-624"]) expect(applyStoredFormsGroups(initialFormsGroupsOpen(path), {}, path), path).toEqual(initialFormsGroupsOpen(path));
  });
  it("storage that is missing, blocked or throwing: reading gives nothing, saving reports false, nothing throws", () => {
    const throwing = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); } };
    for (const storage of [null, undefined, throwing]) {
      expect(readStoredFormsGroups(storage)).toEqual({});
      expect(writeStoredFormsGroups(storage, { "624": true })).toBe(false);
    }
  });
  it("garbage in storage is ignored, piece by piece", () => {
    const read = (raw: string) => readStoredFormsGroups(memoryStorage({ [FORMS_GROUPS_STORAGE_KEY]: raw }));
    for (const raw of ["", "not json", "{", "null", "true", "42", '"open"', "[]", '[{"624":true}]', "{}"]) expect(read(raw), raw).toEqual({});
    expect(read('{"624":"yes","julian-bakery":1}')).toEqual({});
    expect(read('{"624":true,"julian-bakery":null,"company-wide":false,"__proto__":{"x":1},"other":true}')).toEqual({ "624": true }); // unknown names and the always-open group are dropped
    expect(read('{"624":false,"julian-bakery":true}')).toEqual({ "624": false, "julian-bakery": true });
    // and what is drawn with garbage is what is drawn with nothing
    expect(applyStoredFormsGroups(initialFormsGroupsOpen("/dashboard"), read("not json"), "/dashboard")).toEqual({ "julian-bakery": false, "624": false });
  });
  it("where there is no browser (server rendering, these tests) there is no storage, and the menu still renders", () => {
    expect(typeof window).toBe("undefined");
    expect(browserStorage()).toBeNull();
    expect(allLinks(menu("ADMIN"))).toHaveLength(45);
  });
  it("a browser whose localStorage throws on access is treated as having none", () => {
    const g = globalThis as { window?: unknown };
    g.window = Object.defineProperty({}, "localStorage", { get() { throw new Error("SecurityError: access denied"); } });
    try {
      expect(browserStorage()).toBeNull();
      expect(readStoredFormsGroups(browserStorage())).toEqual({});
      expect(writeStoredFormsGroups(browserStorage(), { "624": true })).toBe(false);
    } finally { delete g.window; }
  });
  it("server and browser draw the same first picture: the first render reads the page only, storage is read in an effect afterwards", () => {
    const src = readFileSync(resolve(__dirname, "../Sidebar.tsx"), "utf8");
    expect(src).toContain("useState<FormsGroupsOpen>(() => initialFormsGroupsOpen(pathname))");
    const component = src.slice(src.indexOf("export function Sidebar()"));
    // every storage access of the component is inside an effect or the click handler, never in the render itself
    const uses = Array.from(component.matchAll(/browserStorage\(\)/g)).map((m) => component.slice(0, m.index).split("\n").length);
    expect(uses).toHaveLength(2);
    const firstEffect = component.slice(component.indexOf("useEffect(() => {\n    const stored = readStoredFormsGroups(browserStorage());"));
    expect(firstEffect.startsWith("useEffect")).toBe(true);
    expect(component).toContain("function onToggleFormsGroup(id: string) {");
    // rendering twice with the same page gives the same HTML, whatever is in storage
    expect(menu("ADMIN", "/dashboard/supervisor/pre-op")).toBe(menu("ADMIN", "/dashboard/supervisor/pre-op"));
  });
});

describe("the phone drawer", () => {
  it("the sub-group names are buttons inside the drawer, not links: pressing one changes no page", () => {
    as("SUPERVISOR");
    const html = renderToStaticMarkup(<DashboardShell><p>page</p></DashboardShell>);
    const drawer = html.slice(html.indexOf("<aside"), html.lastIndexOf("</aside>"));
    expect(drawer.match(/<button type="button" data-forms-group-title="true"/g)).toHaveLength(2);
    expect(drawer).not.toMatch(/<a[^>]*data-forms-group-title/);
  });
  it("the drawer closes only when the page changes or the backdrop is tapped: nothing in it listens to the toggle", () => {
    const shell = readFileSync(resolve(__dirname, "../DashboardShell.tsx"), "utf8");
    expect(shell.match(/setSidebarOpen\(false\)/g)).toHaveLength(2); // the page-change effect and the backdrop
    expect(shell).toContain("useEffect(() => {\n    setSidebarOpen(false);\n  }, [pathname]);");
    expect(shell).toContain('onClick={() => setSidebarOpen(false)}\n          aria-hidden="true"');
    expect(shell).toContain("<Sidebar />"); // the menu gets no "close" function it could call
    const sidebar = readFileSync(resolve(__dirname, "../Sidebar.tsx"), "utf8");
    const handler = sidebar.slice(sidebar.indexOf("function onToggleFormsGroup"), sidebar.indexOf("const visibleGeneral"));
    expect(handler).not.toMatch(/router|push\(|href|setSidebarOpen/);
  });
});

describe("the SOON marker still works inside a sub-group", () => {
  it("an entry marked as coming soon is greyed, says SOON and is not a link", () => {
    const item = { ...formsGroups[1].items[0], label: "New 624 form" };
    const html = renderToStaticMarkup(<FormsSubGroup group={formsGroups[1]} open onToggle={() => {}}><ComingSoonEntry item={item} /></FormsSubGroup>);
    expect(html).toContain("New 624 form"); expect(html).toContain(">SOON</span>"); expect(html).toContain("text-gray-300 cursor-default select-none");
    expect(html).not.toContain("<a");
  });
  it("the menu uses it for any Forms entry with comingSoon, and no entry has it today", () => {
    const src = readFileSync(resolve(__dirname, "../Sidebar.tsx"), "utf8");
    expect(src).toContain("item.comingSoon ? <ComingSoonEntry key={item.href} item={item} /> : <NavLink key={item.href} item={item} />");
    expect(formsGroups.flatMap((g) => g.items).filter((i) => i.comingSoon)).toEqual([]);
    expect(menu("ADMIN")).not.toContain("SOON");
  });
});

describe("no other section changed", () => {
  it("ADMIN: Logs, Inventory & Alerts, Purchasing, Planning, Suppliers, Compliance and Administration have the same entries, labels, order and pages as before", () => {
    const t = tree(menu("ADMIN"));
    for (const [title, entries] of Object.entries(UNCHANGED)) expect(t.find((s) => s.title === title)!.entries, title).toEqual(entries);
    expect(t.map((s) => s.title)).toEqual([null, "Forms", ...Object.keys(UNCHANGED)]);
  });
  it("SUPERVISOR: Logs, the four Inventory & Alerts entries and Compliance, as before; the admin sections are absent", () => {
    const t = tree(menu("SUPERVISOR"));
    expect(t.find((s) => s.title === "Logs")!.entries).toEqual(UNCHANGED.Logs);
    expect(t.find((s) => s.title === "Inventory & Alerts")!.entries).toEqual(SUPERVISOR_INVENTORY);
    expect(t.find((s) => s.title === "Compliance")!.entries).toEqual(UNCHANGED.Compliance);
    expect(t.map((s) => s.title)).toEqual([null, "Forms", "Logs", "Inventory & Alerts", "Compliance"]);
  });
  it("the badge code and its data fetching are untouched: same six addresses, same rules", () => {
    const src = readFileSync(resolve(__dirname, "../Sidebar.tsx"), "utf8");
    expect(Array.from(src.matchAll(/fetch\("([^"]+)"\)/g)).map((m) => m[1])).toEqual([
      "/api/supplier-management/alerts", "/api/inventory/badge-count", "/api/purchasing/badge-count", "/api/integrations/shipstation/bundle-config/badge-count", "/api/task-instances/my-badge", "/api/task-instances/missed-badge",
    ]);
    expect(Array.from(src.matchAll(/label: "([^"]+)",\n\s+href: "[^"]+",\n\s+icon: \w+,\n\s+roles: [^\n]+\n\s+badge: true/g)).map((m) => m[1])).toEqual(["Dashboard", "Stock Alerts", "Purchase Orders", "ShipStation Data", "Supplier Alerts", "Missed Tasks"]);
    expect(src).toContain('{badgeCount > 9 ? "9+" : badgeCount}');
  });
});

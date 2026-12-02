"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  LayoutDashboard,
  CalendarCheck,
  Gauge,
  Users,
  Settings,
  ChevronRight,
  ClipboardCheck,
  ScrollText,
  FileStack,
  FileText,
  BookMarked,
  Dna,
  Building2,
  Package,
  Bell,
  Settings2,
  ListChecks,
  Droplets,
  FlaskConical,
  Truck,
  Warehouse,
  ArrowLeftRight,
  ScanSearch,
  ClipboardList,
  ShieldAlert,
  AlertTriangle,
  TrendingUp,
  ShoppingCart,
  BarChart2,
  MapPin,
  ShieldCheck,
  Wrench,
  Users2,
  ClipboardX,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { QUALITY_ROLES, canUseQuality } from "@/lib/quality";

import { cn } from "@/lib/utils";


// ---------------------------------------------------------------------------
// Nav active-state helper
// ---------------------------------------------------------------------------

/**
 * Returns true when `pathname` matches `href` as an active nav item.
 * Uses exact match for the root dashboard and any item marked `exact`.
 * For all other items: exact match OR a path-segment-boundary prefix
 * (href + "/") — prevents "/pre-op" activating when at "/pre-op-624".
 */
export function isNavActive(pathname: string, href: string, exact?: boolean): boolean {
  if (href === "/dashboard" || exact) return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}

// ---------------------------------------------------------------------------
// Nav structure
// ---------------------------------------------------------------------------
const generalNav = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    roles: ["SUPERVISOR", "ADMIN"],
    badge: true,
  },
  {
    label: "R&D",
    href: "/dashboard/admin/rd/projects",
    icon: FlaskConical,
    roles: ["ADMIN"],
  },
];

// Forms: three sub-groups. The two facility groups can be collapsed; "Company-wide" is always shown.
// Every entry is visible to both roles. Shipping is for everyone who is signed in, whatever their role.
type FormsItem = {
  label: string;
  href: string;
  icon: typeof ClipboardCheck;
  roles: string[];
  exact?: boolean;
  comingSoon?: boolean;
  /** Shown to anyone who is signed in, whatever their role (the role list is not used). */
  anySignedIn?: boolean;
};
export type FormsGroup = { id: string; title: string; collapsible: boolean; items: FormsItem[] };

export const formsGroups: FormsGroup[] = [
  {
    id: "julian-bakery",
    title: "Julian Bakery",
    collapsible: true,
    items: [
      {
        label: "Pre-Op Inspection",
        href: "/dashboard/supervisor/pre-op",
        icon: ClipboardCheck,
        roles: ["SUPERVISOR", "ADMIN"],
      },
      {
        label: "Daily Cleaning",
        href: "/dashboard/supervisor/cleaning/daily",
        icon: ListChecks,
        roles: ["SUPERVISOR", "ADMIN"],
        comingSoon: false,
      },
      {
        label: "Monthly Cleaning",
        href: "/dashboard/supervisor/cleaning/monthly",
        icon: CalendarCheck,
        roles: ["SUPERVISOR", "ADMIN"],
        comingSoon: false,
      },
    ],
  },
  {
    id: "624",
    title: "624 Facility",
    collapsible: true,
    items: [
      {
        label: "Pre-Op",
        href: "/dashboard/supervisor/pre-op-624",
        icon: ClipboardCheck,
        roles: ["SUPERVISOR", "ADMIN"],
      },
      {
        label: "Daily Cleaning",
        href: "/dashboard/supervisor/daily-cleaning-624",
        icon: ListChecks,
        roles: ["SUPERVISOR", "ADMIN"],
      },
      {
        label: "Monthly Cleaning",
        href: "/dashboard/supervisor/monthly-cleaning-624",
        icon: CalendarCheck,
        roles: ["SUPERVISOR", "ADMIN"],
        exact: false,
      },
      {
        label: "Scales & Thermometers",
        href: "/dashboard/supervisor/verification-624",
        icon: Gauge,
        roles: ["SUPERVISOR", "ADMIN"],
        exact: false,
      },
      {
        label: "Facilities Checklist",
        href: "/dashboard/supervisor/facilities-checklist-624",
        icon: Building2,
        roles: ["SUPERVISOR", "ADMIN"],
        exact: false,
      },
      {
        label: "Foreign Matter Inspection",
        href: "/dashboard/supervisor/foreign-matter-624",
        icon: ScanSearch,
        roles: ["SUPERVISOR", "ADMIN"],
        exact: false,
      },
    ],
  },
  {
    id: "company-wide",
    title: "Company-wide",
    collapsible: false,
    items: [
      {
        label: "Batch Sheet",
        href: "/dashboard/supervisor/batch-sheet",
        icon: ScrollText,
        roles: ["SUPERVISOR", "ADMIN"],
        exact: true,
      },
      {
        label: "Shipping",
        href: "/dashboard/shipping",
        icon: Truck,
        roles: [],
        anySignedIn: true,
      },
      {
        label: "Receiving",
        href: "/dashboard/supervisor/receiving",
        icon: Truck,
        roles: ["SUPERVISOR", "ADMIN"],
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Forms sub-groups: which are open
// ---------------------------------------------------------------------------

/** Where the user's own choice (open or closed, per sub-group) is kept on this device. */
export const FORMS_GROUPS_STORAGE_KEY = "julianFsms.sidebar.formsGroups";
export type FormsGroupsOpen = Record<string, boolean>;
type StorageLike = Pick<Storage, "getItem" | "setItem">;

const collapsibleFormsGroups = () => formsGroups.filter((g) => g.collapsible);

/** The collapsible sub-group that holds the current page, or null when the page is in none of them. */
export function formsGroupOfPath(pathname: string): string | null {
  return collapsibleFormsGroups().find((g) => g.items.some((item) => isNavActive(pathname, item.href, item.exact)))?.id ?? null;
}

/** The starting state, from the page alone: every sub-group closed, except the one that holds the current page. */
export function initialFormsGroupsOpen(pathname: string): FormsGroupsOpen {
  const current = formsGroupOfPath(pathname);
  return Object.fromEntries(collapsibleFormsGroups().map((g) => [g.id, g.id === current]));
}

/** Arriving on a page inside a sub-group opens that sub-group. Nothing else changes. */
export function expandFormsGroupForPath(open: FormsGroupsOpen, pathname: string): FormsGroupsOpen {
  const current = formsGroupOfPath(pathname);
  return current && !open[current] ? { ...open, [current]: true } : open;
}

/** The remembered choices applied on top of the current state. The sub-group of the current page stays open. */
export function applyStoredFormsGroups(open: FormsGroupsOpen, stored: FormsGroupsOpen, pathname: string): FormsGroupsOpen {
  const current = formsGroupOfPath(pathname);
  const next = { ...open };
  for (const g of collapsibleFormsGroups()) if (typeof stored[g.id] === "boolean" && g.id !== current) next[g.id] = stored[g.id];
  return next;
}

/** The user opens or closes one sub-group by hand. */
export function toggleFormsGroup(open: FormsGroupsOpen, id: string): FormsGroupsOpen {
  return { ...open, [id]: !open[id] };
}

/** The browser's storage, or null when there is none or it is blocked. Never throws. */
export function browserStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** The remembered choices. Anything missing, unreadable or not understood is ignored. Never throws. */
export function readStoredFormsGroups(storage: StorageLike | null | undefined): FormsGroupsOpen {
  try {
    const raw = storage?.getItem(FORMS_GROUPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: FormsGroupsOpen = {};
    for (const g of collapsibleFormsGroups()) {
      const value = (parsed as Record<string, unknown>)[g.id];
      if (typeof value === "boolean") out[g.id] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Remembers the choices. Returns false when they could not be saved. Never throws. */
export function writeStoredFormsGroups(storage: StorageLike | null | undefined, choices: FormsGroupsOpen): boolean {
  try {
    if (!storage) return false;
    storage.setItem(FORMS_GROUPS_STORAGE_KEY, JSON.stringify(choices));
    return true;
  } catch {
    return false;
  }
}

/**
 * One Forms sub-group: its name and its entries. A collapsible one is a button with a chevron
 * (Enter and Space work because it is a real button); the other is a small label, always open.
 * A closed sub-group keeps its entries in the page, hidden.
 */
export function FormsSubGroup({ group, open, onToggle, children }: { group: FormsGroup; open: boolean; onToggle: (id: string) => void; children: ReactNode }) {
  const listId = `forms-group-${group.id}`;
  if (!group.collapsible) {
    return (
      <div data-forms-group={group.id}>
        <p data-forms-group-title className="px-3 pt-3 pb-1 font-mono text-[11px] font-semibold text-gray-500">
          {group.title}
        </p>
        <div id={listId} className="space-y-0.5">{children}</div>
      </div>
    );
  }
  return (
    <div data-forms-group={group.id}>
      <button
        type="button"
        data-forms-group-title
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => onToggle(group.id)}
        className="w-full min-h-[44px] flex items-center gap-2 px-3 rounded-md text-left text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <ChevronRight className={cn("w-3.5 h-3.5 shrink-0 transition-transform", open && "rotate-90")} aria-hidden="true" />
        <span className="font-mono text-[11px] font-semibold">{group.title}</span>
      </button>
      <div id={listId} hidden={!open} className="space-y-0.5">{children}</div>
    </div>
  );
}

/** A form that is announced but not open yet: greyed, not clickable, marked SOON. */
export function ComingSoonEntry({ item }: { item: Pick<FormsItem, "label" | "icon"> }) {
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-md text-sm text-gray-300 cursor-default select-none">
      <item.icon className="w-4 h-4 shrink-0 text-gray-300" />
      <span className="flex-1 font-mono text-[13px]">{item.label}</span>
      <span className="text-[9px] font-mono font-semibold bg-gray-100 text-gray-400 px-1.5 py-0.5 rounded">
        SOON
      </span>
    </div>
  );
}

const logsNav = [
  {
    label: "Pre-Op Inspection",
    href: "/dashboard/logs/pre-op",
    icon: ClipboardCheck,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Lot Traceability",
    href: "/dashboard/logs/lot-traceability",
    icon: BookMarked,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Allergen Log",
    href: "/dashboard/logs/allergen-changeover",
    icon: Dna,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Cleaning Log",
    href: "/dashboard/logs/cleaning",
    icon: Droplets,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Receiving Log",
    href: "/dashboard/logs/receiving",
    icon: Truck,
    roles: ["SUPERVISOR", "ADMIN"],
  },
];

const inventoryNav = [
  {
    label: "Current Stock",
    href: "/dashboard/inventory/current",
    icon: Warehouse,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Stock Alerts",
    href: "/dashboard/inventory/alerts",
    icon: AlertTriangle,
    roles: ["SUPERVISOR", "ADMIN"],
    badge: true,
  },
  {
    label: "Movement History",
    href: "/dashboard/inventory/movements",
    icon: ArrowLeftRight,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Lot Lookup",
    href: "/dashboard/inventory/lot-lookup",
    icon: ScanSearch,
    roles: ["SUPERVISOR", "ADMIN"],
  },
  {
    label: "Cycle Count",
    href: "/dashboard/inventory/cycle-count",
    icon: ClipboardList,
    roles: ["ADMIN"],
  },
  {
    label: "Initial Stock Entry",
    href: "/dashboard/admin/inventory/initial-stock-entry",
    icon: FileText,
    roles: ["ADMIN"],
  },
  {
    label: "Quarantine",
    href: "/dashboard/admin/quarantine",
    icon: ShieldAlert,
    roles: ["ADMIN"],
  },
];

// Quality — Customer Incidents and CAPA. Shown as the last entry of the top, untitled group (after Dashboard and R&D).
// Who sees it is decided by canUseQuality (the same check the pages and the routes use), not by a role list here.
const qualityNav = [
  {
    label: "Quality",
    href: "/dashboard/admin/quality",
    icon: ShieldCheck,
    roles: [...QUALITY_ROLES],
  },
];

// Maintenance work orders: for everyone who is signed in, whatever their role. Last entry of the top, untitled group.
// (Shipping is in Forms, under Company-wide.)
const workOrdersNav = [
  {
    label: "Work Orders",
    href: "/dashboard/work-orders",
    icon: Wrench,
    roles: [] as string[],
  },
];

// Purchasing (admin only)
const purchasingNav = [
  {
    label: "Ingredient Forecast",
    href: "/dashboard/admin/planning/ingredient-forecast",
    icon: TrendingUp,
    roles: ["ADMIN"],
  },
  {
    label: "Purchase Orders",
    href: "/dashboard/admin/purchasing/purchase-orders",
    icon: ShoppingCart,
    roles: ["ADMIN"],
    badge: true,
  },
];

// Planning (admin only)
const planningNav = [
  {
    label: "Demand Forecast",
    href: "/dashboard/admin/planning/demand-forecast",
    icon: BarChart2,
    roles: ["ADMIN"],
  },
  {
    label: "ShipStation Data",
    href: "/dashboard/admin/planning/shipstation-data",
    icon: Truck,
    roles: ["ADMIN"],
    badge: true,
  },
  {
    label: "Distribution Data",
    href: "/dashboard/admin/planning/distribution-data",
    icon: MapPin,
    roles: ["ADMIN"],
  },
];

const supplierNav = [
  {
    label: "Suppliers",
    href: "/supplier-management/suppliers",
    icon: Building2,
    roles: ["ADMIN"],
  },
  {
    label: "Materials",
    href: "/supplier-management/materials",
    icon: Package,
    roles: ["ADMIN"],
  },
  {
    label: "Products",
    href: "/supplier-management/products",
    icon: FlaskConical,
    roles: ["ADMIN"],
  },
  {
    label: "Doc Requirements",
    href: "/supplier-management/document-requirements",
    icon: Settings2,
    roles: ["ADMIN"],
  },
  {
    label: "Supplier Alerts",
    href: "/supplier-management/alerts",
    icon: Bell,
    roles: ["ADMIN"],
    badge: true,
  },
];


const complianceNav = [
  {
    label: "SOP Library",
    href: "/dashboard/compliance/sops",
    icon: ShieldCheck,
    roles: ["ADMIN", "SUPERVISOR"],
  },
];

const adminNav = [
  {
    label: "Users",
    href: "/dashboard/admin/users",
    icon: Users,
    roles: ["ADMIN"],
  },
  {
    label: "Batch Sheet Templates",
    href: "/dashboard/admin/batch-sheet-templates",
    icon: FileStack,
    roles: ["ADMIN"],
  },
  {
    label: "Task Rules",
    href: "/dashboard/admin/task-rules",
    icon: ListChecks,
    roles: ["ADMIN"],
  },
  {
    label: "Team Status",
    href: "/dashboard/admin/team-status",
    icon: Users2,
    roles: ["ADMIN"],
  },
  {
    label: "Missed Tasks",
    href: "/dashboard/admin/missed-tasks",
    icon: ClipboardX,
    roles: ["ADMIN"],
    badge: true,
  },
  {
    label: "Settings",
    href: "/admin/settings",
    icon: Settings,
    roles: ["ADMIN"],
  },
];

// ---------------------------------------------------------------------------
// Role badge colours (sidebar bottom panel)
// ---------------------------------------------------------------------------
function roleBadgeClass(role: string) {
  const map: Record<string, string> = {
    SUPERVISOR: "bg-amber-100 text-amber-700",
    ADMIN:      "bg-brand-50  text-brand-700",
  };
  return map[role] ?? "bg-gray-100 text-gray-700";
}

// ---------------------------------------------------------------------------
// Sidebar component
// ---------------------------------------------------------------------------
export function Sidebar() {
  const pathname  = usePathname();
  const { data: session } = useSession();
  const role = session?.user?.role ?? "SUPERVISOR";

  const [alertCount, setAlertCount] = useState(0);
  const [inventoryAlertCount, setInventoryAlertCount] = useState(0);
  const [openPOCount, setOpenPOCount] = useState(0);
  const [bundleConfigCount, setBundleConfigCount] = useState(0);
  const [myTasksBadgeCount, setMyTasksBadgeCount] = useState(0);
  const [myTasksHasOverdue, setMyTasksHasOverdue] = useState(false);
  const [missedTasksBadgeCount, setMissedTasksBadgeCount] = useState(0);

  // Forms sub-groups. The first render depends on the page alone, so the server and the browser agree;
  // what the user chose on this device is applied right after, and never for the sub-group of the current page.
  const [formsGroupsOpen, setFormsGroupsOpen] = useState<FormsGroupsOpen>(() => initialFormsGroupsOpen(pathname));
  const formsGroupChoices = useRef<FormsGroupsOpen>({});

  useEffect(() => {
    const stored = readStoredFormsGroups(browserStorage());
    formsGroupChoices.current = stored;
    setFormsGroupsOpen((open) => applyStoredFormsGroups(open, stored, pathname));
    // Read once, when the menu appears. Later page changes are handled by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setFormsGroupsOpen((open) => expandFormsGroupForPath(open, pathname));
  }, [pathname]);

  function onToggleFormsGroup(id: string) {
    const next = toggleFormsGroup(formsGroupsOpen, id);
    setFormsGroupsOpen(next);
    formsGroupChoices.current = { ...formsGroupChoices.current, [id]: next[id] };
    writeStoredFormsGroups(browserStorage(), formsGroupChoices.current);
  }

  useEffect(() => {
    if (role !== "ADMIN") return;
    fetch("/api/supplier-management/alerts")
      .then((r) => r.json())
      .then((data) => {
        const count =
          (data.expired?.length ?? 0) +
          (data.expiringSoon?.length ?? 0) +
          (data.missingDocs?.length ?? 0);
        setAlertCount(count);
      })
      .catch(() => {});
  }, [role]);

  useEffect(() => {
    fetch("/api/inventory/badge-count")
      .then((r) => r.json())
      .then((d: { total?: number }) => {
        setInventoryAlertCount(d.total ?? 0);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch("/api/purchasing/badge-count")
      .then((r) => r.json())
      .then((d: { count?: number }) => setOpenPOCount(d.count ?? 0))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (role !== "ADMIN") return;
    fetch("/api/integrations/shipstation/bundle-config/badge-count")
      .then((r) => r.json())
      .then((d: { count?: number }) => setBundleConfigCount(d.count ?? 0))
      .catch(() => {});
  }, [role]);

  useEffect(() => {
    function fetchMyBadge() {
      fetch("/api/task-instances/my-badge")
        .then((r) => r.json())
        .then((d: { count?: number; hasOverdue?: boolean }) => {
          setMyTasksBadgeCount(d.count ?? 0);
          setMyTasksHasOverdue(d.hasOverdue ?? false);
        })
        .catch(() => {});
    }
    fetchMyBadge();
    const interval = setInterval(fetchMyBadge, 5 * 60 * 1000);
    window.addEventListener("task-action", fetchMyBadge);
    return () => {
      clearInterval(interval);
      window.removeEventListener("task-action", fetchMyBadge);
    };
  }, []);

  useEffect(() => {
    if (role !== "ADMIN") return;
    function fetchMissedBadge() {
      fetch("/api/task-instances/missed-badge")
        .then((r) => r.json())
        .then((d: { count?: number }) => setMissedTasksBadgeCount(d.count ?? 0))
        .catch(() => {});
    }
    fetchMissedBadge();
    const interval = setInterval(fetchMissedBadge, 5 * 60 * 1000);
    window.addEventListener("task-action", fetchMissedBadge);
    return () => {
      clearInterval(interval);
      window.removeEventListener("task-action", fetchMissedBadge);
    };
  }, [role]);

  const visibleGeneral            = generalNav.filter((item)            => item.roles.includes(role));
  // No session means no Quality entry, whatever the fallback role above is
  const visibleQuality            = canUseQuality(session?.user?.role) ? qualityNav : [];
  const visibleWorkOrders         = session?.user ? workOrdersNav : [];
  const visibleFormsGroups        = formsGroups
    .map((group) => ({ group, items: group.items.filter((item) => (item.anySignedIn ? !!session?.user : item.roles.includes(role))) }))
    .filter(({ items }) => items.length > 0);
  const visibleLogs               = logsNav.filter((item)               => item.roles.includes(role));
  const visibleInventory          = inventoryNav.filter((item)          => item.roles.includes(role));
  const visiblePurchasing  = purchasingNav.filter((item)  => item.roles.includes(role));
  const visiblePlanning    = planningNav.filter((item)    => item.roles.includes(role));
  const visibleSupplier    = supplierNav.filter((item)    => item.roles.includes(role));
  const visibleCompliance  = complianceNav.filter((item)  => item.roles.includes(role));
  const visibleAdmin       = adminNav.filter((item)       => item.roles.includes(role));

  function NavLink({ item }: { item: (typeof generalNav)[number] & { exact?: boolean; badge?: boolean } }) {
    const active = isNavActive(pathname, item.href, item.exact);

    let badgeCount: number;
    let badgeColor: string;
    if (item.href === "/dashboard") {
      badgeCount = myTasksBadgeCount;
      badgeColor = myTasksHasOverdue ? "bg-[#D64D4D]" : "bg-amber-500";
    } else if (item.href === "/dashboard/inventory/alerts") {
      badgeCount = inventoryAlertCount;
      badgeColor = "bg-[#D64D4D]";
    } else if (item.href === "/dashboard/admin/purchasing/purchase-orders") {
      badgeCount = openPOCount;
      badgeColor = "bg-blue-500";
    } else if (item.href === "/dashboard/admin/planning/shipstation-data") {
      badgeCount = bundleConfigCount;
      badgeColor = "bg-amber-500";
    } else if (item.href === "/dashboard/admin/missed-tasks") {
      badgeCount = missedTasksBadgeCount;
      badgeColor = "bg-amber-500";
    } else {
      badgeCount = alertCount;
      badgeColor = "bg-[#D64D4D]";
    }

    return (
      <Link
        href={item.href}
        className={cn(
          "flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors group",
          active
            ? "bg-brand-50 text-brand-600"
            : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
        )}
      >
        <item.icon
          className={cn(
            "w-4 h-4 shrink-0",
            active ? "text-brand-600" : "text-gray-400 group-hover:text-gray-600"
          )}
        />
        <span className="flex-1 font-mono text-[13px]">{item.label}</span>
        {item.badge && badgeCount > 0 && (
          <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full ${badgeColor} text-white text-[10px] font-bold leading-none shrink-0`}>
            {badgeCount > 9 ? "9+" : badgeCount}
          </span>
        )}
        {active && !item.badge && <ChevronRight className="w-3 h-3 ml-auto text-brand-500" />}
        {active && item.badge && badgeCount === 0 && <ChevronRight className="w-3 h-3 ml-auto text-brand-500" />}
      </Link>
    );
  }

  return (
    <aside className="w-64 bg-white border-r border-gray-200 flex flex-col h-full">
      {/* Logo */}
      <div className="px-6 py-5 border-b border-gray-200">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md overflow-hidden shrink-0">
            <Image src="/icon-192.png" alt="Julian Bakery" width={32} height={32} className="w-full h-full object-cover" priority />
          </div>
          <div>
            <p className="font-bold text-black text-sm leading-tight font-garamond">
              Julian Bakery
            </p>
            <p className="text-[10px] text-gray-500 font-mono">Food Safety Management</p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto" style={{ WebkitOverflowScrolling: "touch" }}>
        {/* The top group has no title. Quality closes it, for those who may use it. */}
        {[...visibleGeneral, ...visibleQuality, ...visibleWorkOrders].map((item) => (
          <NavLink key={item.href} item={item} />
        ))}

        {visibleFormsGroups.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Forms
              </p>
            </div>
            {visibleFormsGroups.map(({ group, items }) => (
              <FormsSubGroup key={group.id} group={group} open={!group.collapsible || !!formsGroupsOpen[group.id]} onToggle={onToggleFormsGroup}>
                {items.map((item) =>
                  item.comingSoon ? <ComingSoonEntry key={item.href} item={item} /> : <NavLink key={item.href} item={item} />
                )}
              </FormsSubGroup>
            ))}
          </>
        )}

        {visibleLogs.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Logs
              </p>
            </div>
            {visibleLogs.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </>
        )}

        {visibleInventory.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Inventory &amp; Alerts
              </p>
            </div>
            {visibleInventory.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </>
        )}

        {visiblePurchasing.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Purchasing
              </p>
            </div>
            {visiblePurchasing.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </>
        )}

        {visiblePlanning.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Planning (Under Construction)
              </p>
            </div>
            {visiblePlanning.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </>
        )}

        {visibleSupplier.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Suppliers
              </p>
            </div>
            {visibleSupplier.map((item) => (
              <NavLink key={item.href} item={item as Parameters<typeof NavLink>[0]["item"]} />
            ))}
          </>
        )}

        {visibleCompliance.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Compliance
              </p>
            </div>
            {visibleCompliance.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </>
        )}

        {visibleAdmin.length > 0 && (
          <>
            <div className="pt-4 pb-1 px-3">
              <p className="text-[10px] font-mono font-semibold text-gray-400 uppercase tracking-wider">
                Administration
              </p>
            </div>
            {visibleAdmin.map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          </>
        )}
      </nav>

      {/* User info */}
      <div className="px-3 py-4 border-t border-gray-200">
        <div className="px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-gray-900 truncate font-garamond">
              {session?.user?.name}
            </p>
            <span
              className={cn(
                "shrink-0 inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-semibold",
                roleBadgeClass(role)
              )}
            >
              {role}
            </span>
          </div>
          <p className="text-xs text-gray-500 truncate mt-0.5 font-mono">
            {session?.user?.email}
          </p>
        </div>
      </div>
    </aside>
  );
}

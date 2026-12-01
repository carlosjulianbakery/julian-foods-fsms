/** Maintenance Work Orders, editing a request: the pure rules, the SQL as applied, and what the screen shows. */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));

import { WorkOrderRecord, type WorkOrderRecordProps } from "@/components/work-orders/WorkOrderRecord";
import { NotificationType } from "@/generated/prisma";
import {
  REQUEST_EDIT_ACTIONS, REQUEST_EDIT_FIELDS, WO_ACTION_LABELS, WO_NOTIFICATION_TYPES, describeWoChange, dueDateFor, editNeedsReason, notificationHref, parseRequestEdit, priorityDueDate, woNotificationKey, workOrderCan,
} from "@/lib/work-orders";
import { WORK_ORDER_PHASE2_SQL, WORK_ORDER_REQUEST_EDIT_SQL, WORK_ORDER_TABLES_SQL } from "@/lib/work-orders-sql";

const noop = () => {};
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

describe("who may edit: one helper", () => {
  const admin = { id: "a", role: "ADMIN" }, supervisor = { id: "s", role: "SUPERVISOR" }, requester = { id: "r", role: "EMPLOYEE" }, assignee = { id: "x", role: "EMPLOYEE" };
  const wo = (status: string, requestedById: string | null = "r") => ({ status, requestedById, assigneeId: "x" });
  it("Open or In progress: the requester or an admin; never the assignee or another supervisor", () => {
    for (const status of ["open", "in_progress"]) {
      expect([admin, requester, assignee, supervisor].map((v) => workOrderCan.editRequest(v, wo(status))), status).toEqual([true, true, false, false]);
    }
  });
  it("Completed or Cancelled: an admin only", () => {
    for (const status of ["completed", "cancelled"]) expect([admin, requester, assignee, supervisor].map((v) => workOrderCan.editRequest(v, wo(status))), status).toEqual([true, false, false, false]);
  });
  it("a requester whose account was deleted leaves only admins; a supervisor who IS the requester may edit", () => {
    expect([admin, requester].map((v) => workOrderCan.editRequest(v, wo("open", null)))).toEqual([true, false]);
    expect(workOrderCan.editRequest(supervisor, wo("open", "s"))).toBe(true);
  });
  it("the priority: an admin, and only while the work order is open", () => {
    expect(["open", "in_progress", "completed", "cancelled"].map((status) => workOrderCan.changePriority(admin, { status }))).toEqual([true, true, false, false]);
    for (const v of [requester, assignee, supervisor]) expect(workOrderCan.changePriority(v, { status: "open" })).toBe(false);
  });
  it("a reason is needed for a priority change and for any correction of a locked work order, and for nothing else", () => {
    expect([editNeedsReason({ status: "open" }, false), editNeedsReason({ status: "in_progress" }, false), editNeedsReason({ status: "open" }, true), editNeedsReason({ status: "completed" }, false), editNeedsReason({ status: "cancelled" }, false)])
      .toEqual([false, false, true, true, true]);
  });
  it("the facility is not among the editable fields", () => {
    expect([...REQUEST_EDIT_FIELDS]).toEqual(["requestType", "equipmentId", "equipmentName", "problem", "priority"]);
  });
});

describe("the due date after a priority change", () => {
  it("counted from the day of the request: High the same day, Medium 7 days later, Low 30 days later", () => {
    expect([priorityDueDate("high", "2026-11-25", "2026-11-25"), priorityDueDate("medium", "2026-11-25", "2026-11-25"), priorityDueDate("low", "2026-11-25", "2026-11-25")]).toEqual(["2026-11-25", "2026-12-02", "2026-12-25"]);
    expect(priorityDueDate("medium", "2026-11-25", "2026-11-28")).toBe(dueDateFor("medium", "2026-11-25"));
  });
  it("never earlier than the day of the change", () => {
    expect(priorityDueDate("high", "2026-11-25", "2026-12-02")).toBe("2026-12-02");
    expect(priorityDueDate("medium", "2026-11-25", "2026-12-02")).toBe("2026-12-02");
    expect(priorityDueDate("medium", "2026-11-25", "2026-12-03")).toBe("2026-12-03");
    expect(priorityDueDate("low", "2026-11-25", "2026-12-24")).toBe("2026-12-25");
    expect(priorityDueDate("low", "2026-11-25", "2027-01-15")).toBe("2027-01-15");
  });
  it("across a month end and a year end", () => {
    expect(priorityDueDate("medium", "2026-12-28", "2026-12-28")).toBe("2027-01-04");
    expect(priorityDueDate("low", "2026-12-15", "2026-12-15")).toBe("2027-01-14");
  });
});

describe("reading an edit", () => {
  it("only what was sent is read", () => {
    expect(parseRequestEdit({ problem: "  New text. " })).toEqual({ data: { problem: "New text." }, problems: [] });
    expect(parseRequestEdit({})).toEqual({ data: {}, problems: [] });
    expect(parseRequestEdit(null)).toEqual({ data: {}, problems: [] });
  });
  it("the equipment: a list item, or 'other' with a name typed by hand", () => {
    expect(parseRequestEdit({ equipmentId: "eq-1" }).data).toEqual({ equipmentId: "eq-1" });
    expect(parseRequestEdit({ equipmentId: "other", equipmentName: " Proofer   room " }).data).toEqual({ equipmentId: null, equipmentName: "Proofer room" });
    expect(parseRequestEdit({ equipmentName: "Proofer room" }).data).toEqual({ equipmentId: null, equipmentName: "Proofer room" });
    expect(parseRequestEdit({ equipmentId: "other", equipmentName: "" }).problems.map((p) => p.field)).toEqual(["equipmentName"]);
  });
  it("wrong values are refused by field; things that are not request fields are ignored", () => {
    expect(parseRequestEdit({ requestType: "x", priority: "urgent", problem: "" }).problems.map((p) => p.field)).toEqual(["requestType", "problem", "priority"]);
    expect(parseRequestEdit({ status: "completed", assigneeId: "someone", dueDate: "2030-01-01", reference: "WO-1", requestedById: "me", problem: "ok" }).data).toEqual({ problem: "ok" });
  });
});

describe("the change log and the notification kind", () => {
  it("three new actions, each with a plain label", () => {
    expect([WO_ACTION_LABELS.request_edited, WO_ACTION_LABELS.priority_changed, WO_ACTION_LABELS.corrected]).toEqual(["Request edited", "Priority changed", "Corrected by an admin"]);
    expect([...REQUEST_EDIT_ACTIONS]).toEqual(["request_edited", "priority_changed", "corrected"]);
  });
  it("a change reads in plain words", () => {
    expect(describeWoChange({ field: "priority", from: "medium", to: "high" })).toBe("Priority: Medium → High");
    expect(describeWoChange({ field: "dueDate", from: "2026-12-02", to: "2026-11-25" })).toBe("Due date: 12/02/2026 → 11/25/2026");
    expect(describeWoChange({ field: "requestType", from: "machinery_equipment", to: "facility" })).toBe("Request type: Machinery / Equipment → Facility");
    expect(describeWoChange({ field: "equipmentName", from: "Mixer 2", to: "Oven 1" })).toBe("Equipment or area: Mixer 2 → Oven 1");
    expect(describeWoChange({ field: "equipmentSource", from: "Typed by hand", to: "From the list" })).toBe("Equipment chosen: Typed by hand → From the list");
  });
  it("WORK_ORDER_UPDATED is a notification kind the database knows, and the bell opens its work order", () => {
    expect(Object.keys(NotificationType)).toContain("WORK_ORDER_UPDATED");
    expect([...WO_NOTIFICATION_TYPES]).toContain("WORK_ORDER_UPDATED");
    expect(notificationHref({ type: "WORK_ORDER_UPDATED", dedupeKey: woNotificationKey("WORK_ORDER_UPDATED", "cmx123abc", "ev9") })).toBe("/dashboard/work-orders/cmx123abc");
    expect(notificationHref({ type: "WORK_ORDER_UPDATED", dedupeKey: "" })).toBe("/dashboard/work-orders");
    // the bell has no list of kinds of its own: it asks this one function
    const bell = readFileSync(resolve(__dirname, "../../components/layout/NotificationBell.tsx"), "utf8");
    expect(bell).toContain('router.push(notificationHref(n) ?? "/dashboard")');
    expect(bell).not.toMatch(/WORK_ORDER_|TASK_DUE|TASK_OVERDUE/);
  });
});

describe("the database setup", () => {
  it("one additive column and one new enum value; nothing else, and the earlier statements are as they were applied", () => {
    expect(WORK_ORDER_REQUEST_EDIT_SQL).toEqual([
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS "requestUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`,
      `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_UPDATED'`,
    ]);
    expect(WORK_ORDER_TABLES_SQL).toHaveLength(11);
    expect(WORK_ORDER_PHASE2_SQL).toHaveLength(6);
    expect([...WORK_ORDER_TABLES_SQL, ...WORK_ORDER_PHASE2_SQL].join("\n")).not.toMatch(/requestUpdatedAt|WORK_ORDER_UPDATED/);
  });
  it("the Prisma schema has the column and the enum value", () => {
    const schema = readFileSync(resolve(__dirname, "../../../prisma/schema.prisma"), "utf8");
    expect(schema).toMatch(/requestUpdatedAt DateTime +@default\(now\(\)\)/);
    const enumBlock = schema.slice(schema.indexOf("enum NotificationType {"), schema.indexOf("}", schema.indexOf("enum NotificationType {")));
    expect(enumBlock.split("\n").map((l) => l.trim()).filter((l) => /^[A-Z_]+$/.test(l))).toEqual(["TASK_DUE_SOON", "TASK_DUE_TODAY", "TASK_OVERDUE", "TASK_ESCALATED", "TASK_MISSED", "WORK_ORDER_ASSIGNED", "WORK_ORDER_COMPLETED", "WORK_ORDER_CANCELLED", "WORK_ORDER_UPDATED"]);
  });
  it("no shared task code was needed: the edit lives in the Work Order files", () => {
    for (const file of ["task-generator.ts", "task-completion.ts", "calendar-generator.ts", "window-tasks.ts", "task-reminders.ts", "task-escalation.ts", "notify.ts"]) {
      expect(readFileSync(resolve(__dirname, "..", file), "utf8"), file).not.toMatch(/requestUpdatedAt|WORK_ORDER_UPDATED|editWorkOrderRequest/);
    }
  });
});

describe("the record page: editing the request", () => {
  const RECORD = {
    id: "wo1", reference: "WO-2026-004", facility: "624", requestType: "machinery_equipment", equipmentId: null, equipmentName: "Mixer 2", problem: "The belt slips under load.", priority: "medium", status: "open",
    dueDate: "2026-12-02", requestedById: "emma", requestedByName: "Emma Requester", requestedAt: "2026-11-25T18:00:00.000Z", assigneeId: "eric", assigneeName: "Eric Assignee", updatedAt: "2026-11-25T18:00:00.000Z",
    requestUpdatedAt: "2026-11-25T18:00:00.000Z", startDate: null, startTime: null, stopTime: null, repairedByKind: null, repairedByUserId: null, repairedByName: "", toolsAccounted: null, workDescription: "",
    completedDate: null, signatureName: "", signedAt: null, cancelledAt: null, cancelReason: null,
  };
  const props = (over: Partial<WorkOrderRecordProps> = {}, record: Record<string, string | boolean | null> = {}): WorkOrderRecordProps => ({
    record: { ...RECORD, ...record }, events: [], users: [{ id: "eric", name: "Eric Assignee" }], viewer: { id: "emma", name: "Emma Requester" }, can: { work: false, reassign: true, cancel: true },
    assigneeActive: true, today: "2026-11-25", onStart: noop, onSaveDraft: noop, onComplete: noop, onReassign: noop, onCancel: noop,
    requestEdit: { allowed: true, priority: false, locked: false, version: "2026-11-25T18:00:00.000Z" }, equipment: [{ id: "eq-oven", name: "Oven 1" }], onEditRequest: noop, ...over,
  });
  const render = (over: Partial<WorkOrderRecordProps> = {}, record: Record<string, string | boolean | null> = {}) => renderToStaticMarkup(<WorkOrderRecord {...props(over, record)} />);

  it("an Edit button for who may edit, tall enough for a thumb; none for anyone else", () => {
    expect(render()).toMatch(/<button[^>]*data-action="edit-request"[^>]*class="[^"]*min-h-\[44px\]/);
    expect(text(render())).toContain("Edit the request");
    expect(render({ requestEdit: { allowed: false, priority: false, locked: false, version: "v" } })).not.toContain('data-action="edit-request"');
    expect(render({ requestEdit: undefined })).not.toContain('data-action="edit-request"');
    // closed until pressed: the record reads as before
    expect(render()).not.toContain('data-panel="edit"');
    expect(text(render())).toContain("The belt slips under load.");
  });

  it("the edit form is pre-filled, has the same picker as a new order (with Other), and no facility field", () => {
    const html = render({ initialPanel: "edit" });
    expect(html).toContain('data-panel="edit"');
    expect(html).toMatch(/<textarea[^>]*data-field="edit-problem"[^>]*>The belt slips under load\.<\/textarea>/);
    expect(html).toMatch(/<option value="machinery_equipment" selected="">Machinery \/ Equipment<\/option>/);
    expect(html).toContain('<option value="eq-oven">Oven 1</option>');
    expect(html).toMatch(/<option value="other" selected="">Other \(type the name\)<\/option>/);
    expect(html).toMatch(/<input[^>]*data-field="edit-equipmentName"[^>]*value="Mixer 2"|<input[^>]*value="Mixer 2"[^>]*data-field="edit-equipmentName"/);
    expect(html).not.toContain('data-field="edit-facility"');
    expect(text(html)).toContain("The facility cannot be changed: cancel the work order and open a new one instead.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-action="save-edit"[^>]*>Nothing changed yet/);
  });

  it("a non-admin sees neither the priority nor a reason box", () => {
    const html = render({ initialPanel: "edit" });
    expect(html).not.toContain('data-field="edit-priority"');
    expect(html).not.toContain('data-field="edit-reason"');
  });

  it("an admin sees the priority; the reason box appears only once the priority is changed", () => {
    const html = render({ initialPanel: "edit", requestEdit: { allowed: true, priority: true, locked: false, version: "v" } });
    expect(html).toContain('data-field="edit-priority"');
    expect(text(html)).toContain("Priority (admin only)");
    expect(text(html)).toContain("Changing it moves the due date and needs a reason.");
    expect(html).not.toContain('data-field="edit-reason"');
  });

  it("a locked work order: 'Correct the request' for an admin, always with a reason, and no priority", () => {
    const locked = { allowed: true, priority: false, locked: true, version: "v" };
    const record = { status: "completed", completedDate: "2026-11-25", signatureName: "Eric Assignee", signedAt: "2026-11-25T20:00:00.000Z" };
    expect(text(render({ requestEdit: locked }, record))).toContain("Correct the request");
    const html = render({ requestEdit: locked, initialPanel: "edit" }, record);
    expect(html).toContain('data-field="edit-reason"');
    expect(text(html)).toContain("Reason for the correction (required)");
    expect(html).not.toContain('data-field="edit-priority"');
    expect(text(html)).toContain("This work order is closed. As an admin you can correct the request");
  });

  it("the item it already has stays in the picker even when it is no longer in the list", () => {
    const html = render({ initialPanel: "edit" }, { equipmentId: "eq-old", equipmentName: "Old Slicer" });
    expect(html).toMatch(/<option value="eq-old" selected="">Old Slicer \(no longer in the list\)<\/option>/);
    expect(html).not.toContain('data-field="edit-equipmentName"');
  });

  it("once edited, the record says so and points at the change log, which has the old and new values and the reason", () => {
    const html = render({ events: [
      { id: "e2", action: "priority_changed", userName: "Carlos Gomory", createdAt: "2026-11-25T20:00:00.000Z", note: "The line is down", changes: [{ field: "priority", from: "medium", to: "high" }, { field: "dueDate", from: "2026-12-02", to: "2026-11-25" }] },
      { id: "e1", action: "created", userName: "Emma Requester", createdAt: "2026-11-25T18:00:00.000Z", note: null, changes: [] },
    ] });
    const t = text(html);
    expect(html).toContain("data-edited");
    expect(t).toContain("Edited 11/25/2026, 12:00 PM PT by Carlos Gomory.");
    expect(t).toContain("Priority changed");
    expect(t).toContain("Priority: Medium → High");
    expect(t).toContain("Due date: 12/02/2026 → 11/25/2026");
    expect(t).toContain("The line is down");
    expect(render()).not.toContain("data-edited");
  });

  it("what was typed in Step 2 and not saved is put back after the page reloads the record", () => {
    const inProgress = { status: "in_progress", startedAt: "2026-11-25T18:30:00.000Z" };
    const html = render({ can: { work: true, reassign: true, cancel: false }, viewer: { id: "eric", name: "Eric Assignee" }, initialStep2: { workDescription: "Tightened the belt and checked the tension.", startTime: "08:15" } }, inProgress);
    expect(html).toMatch(/<textarea[^>]*data-field="workDescription"[^>]*>Tightened the belt and checked the tension\.<\/textarea>/);
    expect(html).toMatch(/data-field="startTime"[^>]*value="08:15"|value="08:15"[^>]*data-field="startTime"/);
    // …and with nothing kept, the form starts from what is saved
    expect(render({ can: { work: true, reassign: true, cancel: false }, viewer: { id: "eric", name: "Eric Assignee" } }, inProgress)).toMatch(/<textarea[^>]*data-field="workDescription"[^>]*><\/textarea>/);
  });

  it("the page keeps the unsaved Step 2 text across every reload, and sends the request's own version with an edit", () => {
    const page = readFileSync(resolve(__dirname, "../../app/(dashboard)/dashboard/work-orders/WorkOrderPage.tsx"), "utf8");
    expect(page).toContain("initialStep2={unsavedStep2.current}");
    expect(page).toContain("onStep2Change={(unsaved) => { unsavedStep2.current = unsaved; }}");
    expect(page).toContain("expectedRequestUpdatedAt: data?.requestEdit?.version");
    // only a successful Step 2 save or completion clears it
    expect(page.match(/unsavedStep2\.current = null/g)).toHaveLength(1);
    expect(page).toContain("if (savesStep2) unsavedStep2.current = null;");
  });
});

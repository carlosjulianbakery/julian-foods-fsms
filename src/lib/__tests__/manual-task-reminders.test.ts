/**
 * Reminders and escalations for manual tasks (no linked form): unchanged by "Mark done". The reminder and
 * escalation code was not modified; this records that a manual task is treated the same whether its rule
 * stores the form key "manual" or, on an old rule, nothing — including the "due tomorrow" reminder that
 * rules with no form key used to miss (fixed in 991b9c4). The stand-in below filters the way the database does.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const data = vi.hoisted(() => ({ tasks: [] as { id: string; due: string; status: string; ownerUserId: string | null; rule: { title: string; ownerId: string; formKey: string | null; escalateAfterDays: number | null } }[] }));
vi.mock("@/lib/prisma", () => {
  type Where = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  // SQL semantics: NULL NOT IN (...) is unknown, so the row is not selected
  const ruleMatches = (rule: { formKey: string | null }, cond: Where): boolean => {
    if (!("formKey" in cond)) return true;
    if (cond.formKey === null) return rule.formKey === null;
    if (cond.formKey && "notIn" in cond.formKey) return rule.formKey !== null && !(cond.formKey.notIn as string[]).includes(rule.formKey);
    return rule.formKey === cond.formKey;
  };
  const matches = (t: (typeof data.tasks)[number], where: Where): boolean => {
    if (where.status && typeof where.status === "string" && t.status !== where.status) return false;
    if (where.status?.in && !where.status.in.includes(t.status)) return false;
    if (where.dueDate instanceof Date && where.dueDate.toISOString().slice(0, 10) !== t.due) return false;
    if (where.dueDate?.gte && t.due < where.dueDate.gte.toISOString().slice(0, 10)) return false;
    if (where.rule && !ruleMatches(t.rule, where.rule)) return false;
    if (where.OR && !(where.OR as Where[]).some((w) => matches(t, w))) return false;
    return true;
  };
  return {
    prisma: {
      ruleInstance: { findMany: vi.fn(async ({ where }: { where: Where }) => data.tasks.filter((t) => matches(t, where)).map((t) => ({ ...t, dueDate: new Date(`${t.due}T00:00:00Z`) }))) },
      user: { findMany: vi.fn(async () => [{ id: "admin-carlos" }, { id: "admin-chris" }]) },
    },
  };
});
vi.mock("@/lib/notify", () => ({ notifyUser: vi.fn() }));

import { notifyUser } from "@/lib/notify";
import { sendReminders } from "@/lib/task-reminders";
import { sendEscalations } from "@/lib/task-escalation";

type MockFn = ReturnType<typeof vi.fn>;
const notify = notifyUser as unknown as MockFn;
const sent = () => notify.mock.calls.map((c) => `${c[0].type} → ${c[0].userId} (${c[0].instanceId})`).sort();
const task = (id: string, due: string, formKey: string | null, status: string) => ({ id, due, status, ownerUserId: null, rule: { title: "Send Samples to EMSL Analytical", ownerId: "owner-1", formKey, escalateAfterDays: null } });

beforeEach(() => {
  vi.clearAllMocks();
  data.tasks = [];
  vi.setSystemTime(new Date("2026-12-02T08:54:57Z")); // 12:54 AM Pacific on 12/02/2026, when the nightly job runs
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe.each([["'manual'", "manual"], ["empty (an old rule)", null]] as [string, string | null][])("a manual task whose rule stores the form key as %s", (_name, formKey) => {
  it("due tomorrow → 'due tomorrow' to the owner; due today → 'due today'", async () => {
    data.tasks = [task("tomorrow", "2026-12-03", formKey, "UPCOMING"), task("today", "2026-12-02", formKey, "DUE_TODAY")];
    expect(await sendReminders()).toEqual({ dueSoon: 1, dueToday: 1, overdue: 0 });
    expect(sent()).toEqual(["TASK_DUE_SOON → owner-1 (tomorrow)", "TASK_DUE_TODAY → owner-1 (today)"]);
  });
  it("overdue → 'overdue' each night for 3 days after the due date, then silence", async () => {
    data.tasks = [task("1-day", "2026-12-01", formKey, "OVERDUE"), task("3-days", "2026-11-29", formKey, "OVERDUE"), task("4-days", "2026-11-28", formKey, "OVERDUE")];
    expect((await sendReminders()).overdue).toBe(2);
    expect(sent()).toEqual(["TASK_OVERDUE → owner-1 (1-day)", "TASK_OVERDUE → owner-1 (3-days)"]);
  });
  it("escalation: every admin, once it is 2 days overdue, and not beyond the 3-day limit", async () => {
    data.tasks = [task("1-day", "2026-12-01", formKey, "OVERDUE"), task("2-days", "2026-11-30", formKey, "OVERDUE"), task("4-days", "2026-11-28", formKey, "OVERDUE")];
    expect(await sendEscalations()).toEqual({ escalated: 2 });
    expect(sent()).toEqual(["TASK_ESCALATED → admin-carlos (2-days)", "TASK_ESCALATED → admin-chris (2-days)"]);
  });
  it("once it is marked done, skipped or missed, nothing more is sent about it", async () => {
    data.tasks = ["DONE", "SKIPPED", "MISSED"].flatMap((status) => [task(`${status}-tomorrow`, "2026-12-03", formKey, status), task(`${status}-today`, "2026-12-02", formKey, status), task(`${status}-late`, "2026-11-30", formKey, status)]);
    expect(await sendReminders()).toEqual({ dueSoon: 0, dueToday: 0, overdue: 0 });
    expect(await sendEscalations()).toEqual({ escalated: 0 });
    expect(sent()).toEqual([]);
  });
  it("reopened by an admin, it is reminded about again like any open task", async () => {
    data.tasks = [task("reopened-late", "2026-11-30", formKey, "OVERDUE"), task("reopened-today", "2026-12-02", formKey, "DUE_TODAY")];
    expect(await sendReminders()).toEqual({ dueSoon: 0, dueToday: 1, overdue: 1 });
  });
});

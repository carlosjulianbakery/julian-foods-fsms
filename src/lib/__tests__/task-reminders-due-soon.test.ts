/**
 * "Due tomorrow" reminders: who gets one. The bug fixed here: a rule with NO linked form never got one,
 * because "form key not in the excluded list" is neither true nor false in the database when there is no
 * form key. The stand-in below applies the filter the way the database does, including that.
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
      user: { findMany: vi.fn(async () => [{ id: "admin-carlos" }]) },
    },
  };
});
vi.mock("@/lib/notify", () => ({ notifyUser: vi.fn() }));

import { notifyUser } from "@/lib/notify";
import { DUE_SOON_EXCLUDED_FORM_KEYS, NOTIFY_MAX_OVERDUE_DAYS, sendReminders } from "@/lib/task-reminders";
import { sendEscalations } from "@/lib/task-escalation";
import { TASK_FORM_REGISTRY } from "@/lib/task-form-registry";

type MockFn = ReturnType<typeof vi.fn>;
const notify = notifyUser as unknown as MockFn;
const sent = (type: string) => notify.mock.calls.map((c) => c[0]).filter((n) => n.type === type);
const task = (id: string, due: string, formKey: string | null, status = "UPCOMING", title = id, ownerId = "user-ivan") => ({ id, due, status, ownerUserId: null, rule: { title, ownerId, formKey, escalateAfterDays: null } });
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.clearAllMocks();
  data.tasks = [];
  at("2026-11-30T08:54:57Z"); // 12:54 AM Pacific on 11/30/2026
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("who gets a 'due tomorrow' reminder", () => {
  it("the excluded list: the daily forms of both facilities (they get 'due today' only) and SOP review (its own job)", () => {
    expect(Array.from(DUE_SOON_EXCLUDED_FORM_KEYS).sort()).toEqual(["daily_cleaning", "daily_cleaning_624", "preop", "preop_624", "sop_review"]);
    for (const key of DUE_SOON_EXCLUDED_FORM_KEYS) expect(TASK_FORM_REGISTRY, key).toHaveProperty(key);
    expect(TASK_FORM_REGISTRY.daily_cleaning_624.label).toBe("Daily Cleaning — 624");
    expect(TASK_FORM_REGISTRY.preop_624.label).toBe("Pre-Op Inspection — 624");
  });

  it.each([
    ["a rule with NO linked form (one-off): the fix", null, true],
    ["batch sheet", "batch_sheet", true], ["Facilities Checklist 624", "facilities_checklist_624", true], ["Scales & Thermometer Verification 624", "verification_624", true],
    ["Foreign Matter Inspection 624", "foreign_matter_624", true], ["Monthly Cleaning", "monthly_cleaning", true], ["Monthly Cleaning 624", "monthly_cleaning_624", true],
    ["receiving", "receiving", true], ["manual task form key", "manual", true],
    ["system-managed: quality review", "quality_review", true], ["system-managed: CAPA follow-up", "quality_capa", true], ["system-managed: maintenance work order", "work_order", true],
    ["a form key the registry does not know", "some_future_form", true],
    ["Daily Cleaning (Julian Bakery)", "daily_cleaning", false], ["Pre-Op (Julian Bakery)", "preop", false],
    ["Daily Cleaning 624", "daily_cleaning_624", false], ["Pre-Op 624", "preop_624", false], ["SOP review", "sop_review", false],
  ])("%s → %s", async (_name, formKey, expected) => {
    data.tasks = [task("t1", "2026-12-01", formKey as string | null)];
    const result = await sendReminders();
    expect(result.dueSoon).toBe(expected ? 1 : 0);
    expect(sent("TASK_DUE_SOON")).toHaveLength(expected ? 1 : 0);
    if (expected) expect(sent("TASK_DUE_SOON")[0]).toMatchObject({ userId: "user-ivan", instanceId: "t1", title: "Task due tomorrow", dedupeKey: "TASK_DUE_SOON:t1:2026-11-30" });
  });

  it("only open tasks due exactly tomorrow: not today's, not the day after, not done or skipped ones", async () => {
    data.tasks = [task("tomorrow", "2026-12-01", null), task("today", "2026-11-30", null, "DUE_TODAY"), task("later", "2026-12-02", null), task("done", "2026-12-01", null, "DONE"), task("skipped", "2026-12-01", null, "SKIPPED"), task("in-progress", "2026-12-01", null, "IN_PROGRESS")];
    await sendReminders();
    expect(sent("TASK_DUE_SOON").map((n) => n.instanceId).sort()).toEqual(["in-progress", "tomorrow"]);
  });

  it("a dry run counts them and sends nothing", async () => {
    data.tasks = [task("t1", "2026-12-01", null), task("t2", "2026-12-01", "batch_sheet")];
    expect(await sendReminders({ dryRun: true })).toMatchObject({ dueSoon: 2 });
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("the other reminder kinds are as they were, for every kind of rule", () => {
  const KEYS = [null, "batch_sheet", "daily_cleaning", "preop", "daily_cleaning_624", "preop_624", "sop_review", "quality_review", "quality_capa", "work_order", "manual"];
  it("'due today' goes out for every open task due today, whatever its form key", async () => {
    data.tasks = KEYS.map((k, i) => task(`t${i}`, "2026-11-30", k, "DUE_TODAY"));
    expect((await sendReminders()).dueToday).toBe(KEYS.length);
    expect(sent("TASK_DUE_TODAY").map((n) => n.dedupeKey)).toEqual(KEYS.map((_, i) => `TASK_DUE_TODAY:t${i}:2026-11-30`));
    expect(sent("TASK_DUE_SOON")).toHaveLength(0);
  });
  it(`'overdue' goes out for every overdue task up to ${NOTIFY_MAX_OVERDUE_DAYS} days back, whatever its form key, and not beyond`, async () => {
    data.tasks = [...KEYS.map((k, i) => task(`o${i}`, "2026-11-27", k, "OVERDUE")), task("too-old", "2026-11-26", null, "OVERDUE"), task("ancient", "2026-10-01", "batch_sheet", "OVERDUE")];
    expect((await sendReminders()).overdue).toBe(KEYS.length);
    expect(sent("TASK_OVERDUE").map((n) => n.instanceId)).not.toContain("too-old");
    expect(sent("TASK_OVERDUE").map((n) => n.instanceId)).not.toContain("ancient");
  });
  it("escalation: every admin, for tasks overdue two days or more (within the 3-day limit), whatever the form key", async () => {
    data.tasks = [task("two-days", "2026-11-28", null, "OVERDUE"), task("one-day", "2026-11-29", "batch_sheet", "OVERDUE"), task("three-days", "2026-11-27", "daily_cleaning", "OVERDUE"), task("four-days", "2026-11-26", null, "OVERDUE")];
    expect((await sendEscalations()).escalated).toBe(2);
    expect(sent("TASK_ESCALATED").map((n) => n.dedupeKey).sort()).toEqual(["TASK_ESCALATED:three-days:admin-carlos", "TASK_ESCALATED:two-days:admin-carlos"]);
  });
});

describe("the twelve production nights, 11/20 to 12/01/2026, replayed", () => {
  // Every task that was open and due the next day at each night's run, as read from production on 12/01/2026:
  // [night, rule, form key, recipient, was a "due tomorrow" sent that night]
  const NIGHTS: [string, string, string | null, string, boolean][] = [
    ["2026-11-22", "Daily Cleaning", "daily_cleaning", "Ivan Torres", false], ["2026-11-22", "Pre-Op Inspection", "preop", "Ivan Torres", false],
    ["2026-11-22", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true], ["2026-11-22", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true],
    ["2026-11-23", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true], ["2026-11-23", "Pre-Op Inspection", "preop", "Ivan Torres", false], ["2026-11-23", "Daily Cleaning", "daily_cleaning", "Ivan Torres", false],
    ["2026-11-23", "Daily Cleaning — 624", "daily_cleaning_624", "Hugo Ayala", true], ["2026-11-23", "Batch Sheet - 624", "batch_sheet", "Hugo Ayala", true], ["2026-11-23", "Pre-Op Inspection — 624", "preop_624", "Hugo Ayala", true],
    ["2026-11-24", "Pre-Op Inspection", "preop", "Ivan Torres", false], ["2026-11-24", "Daily Cleaning", "daily_cleaning", "Ivan Torres", false],
    ["2026-11-25", "Facilities Checklist", "facilities_checklist_624", "Hugo Ayala", true],
    ["2026-11-29", "Daily Cleaning", "daily_cleaning", "Ivan Torres", false], ["2026-11-29", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true],
    ["2026-11-29", "Daily Cleaning — 624", "daily_cleaning_624", "Hugo Ayala", true], ["2026-11-29", "Batch Sheet - 624", "batch_sheet", "Hugo Ayala", true],
    ["2026-11-29", "Pre-Op Inspection — 624", "preop_624", "Hugo Ayala", true], ["2026-11-29", "Pre-Op Inspection", "preop", "Ivan Torres", false],
    ["2026-11-30", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true], ["2026-11-30", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true],
    ["2026-11-30", "Pre-Op Inspection", "preop", "Ivan Torres", false], ["2026-11-30", "Daily Cleaning", "daily_cleaning", "Ivan Torres", false],
    ["2026-11-30", "Send Samples to EMSL Analytical", null, "Carlos Gomory", false],
    ["2026-12-01", "Batch Sheet - Julian Bakery", "batch_sheet", "Ivan Torres", true], ["2026-12-01", "Pre-Op Inspection", "preop", "Ivan Torres", false], ["2026-12-01", "Daily Cleaning", "daily_cleaning", "Ivan Torres", false],
  ];
  const ALL_NIGHTS = ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"];
  const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

  async function replay() {
    const out: { night: string; rule: string; to: string }[] = [];
    for (const night of ALL_NIGHTS) {
      vi.clearAllMocks();
      at(`${night}T08:54:57Z`);
      data.tasks = NIGHTS.filter((n) => n[0] === night).map((n, i) => task(`${night}-${i}`, nextDay(night), n[2], "UPCOMING", n[1], n[3]));
      await sendReminders();
      out.push(...sent("TASK_DUE_SOON").map((n) => ({ night, rule: /"(.*)" is due tomorrow/.exec(n.body)![1], to: n.userId as string })));
    }
    return out;
  }

  it("27 tasks were open and due the next day: 14 got their notice, 12 were Julian Bakery daily forms, 1 had no form", () => {
    expect(NIGHTS).toHaveLength(27);
    expect(NIGHTS.filter((n) => n[4])).toHaveLength(14);
    expect(NIGHTS.filter((n) => n[2] === "daily_cleaning" || n[2] === "preop")).toHaveLength(12);
    expect(NIGHTS.filter((n) => n[2] === null)).toHaveLength(1);
  });

  it("with the fix: the one task without a form now gets its notice — 'Send Samples to EMSL Analytical', night of 11/30, to Carlos Gomory", async () => {
    const now = await replay();
    const fresh = now.filter((n) => !NIGHTS.some((p) => p[0] === n.night && p[1] === n.rule && p[4]));
    expect(fresh).toEqual([{ night: "2026-11-30", rule: "Send Samples to EMSL Analytical", to: "Carlos Gomory" }]);
  });

  it("with the decision to exclude the 624 daily forms: the four Hugo received (11/23 and 11/29) would not be sent; nothing else changes", async () => {
    const now = await replay();
    const before = NIGHTS.filter((n) => n[4]).map((n) => `${n[0]} ${n[1]}`);
    const after = now.map((n) => `${n.night} ${n.rule}`);
    const dropped = before.filter((b) => !after.includes(b));
    expect(dropped).toEqual(["2026-11-23 Daily Cleaning — 624", "2026-11-23 Pre-Op Inspection — 624", "2026-11-29 Daily Cleaning — 624", "2026-11-29 Pre-Op Inspection — 624"]);
    expect(now).toHaveLength(14 - 4 + 1);
    // the Julian Bakery daily forms are still not notified the day before
    expect(now.some((n) => n.rule === "Daily Cleaning" || n.rule === "Pre-Op Inspection")).toBe(false);
    // nights with nothing due the next day send nothing
    for (const quiet of ["2026-11-20", "2026-11-21", "2026-11-26", "2026-11-27", "2026-11-28"]) expect(now.filter((n) => n.night === quiet)).toEqual([]);
  });
});

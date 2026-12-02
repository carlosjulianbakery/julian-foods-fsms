"use client";
import { useState, useEffect, useTransition, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronLeft, ChevronRight, X, Play,
  MoreHorizontal, Brush, FlaskConical,
} from "lucide-react";
import type { TaskInstance } from "./MyTasksClient";
import { addDaysToDateStr } from "@/lib/pacific-time";
import { TASK_FORM_REGISTRY } from "@/lib/task-form-registry";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { useCalendarSync } from "@/hooks/useCalendarSync";
import { FacilityTag } from "@/components/tasks/FacilityTag";
import { getTaskPresentation, getEffectiveStatus, TASK_SORT_PRIORITY } from "@/lib/task-presentation";
import { canSkipTask } from "@/lib/task-actions";
import { sortTasks } from "@/lib/task-order";
import { OPEN_TASK_STATUSES, canReopenDoneTask, isManualTask, requestMarkDone, requestReopenDone, submitDialog } from "@/lib/manual-task";
import {
  MAX_LINES_PER_DAY, chipDayOf, doneDayOf, donePeriodTasksForDay, hiddenTasksNote, lineLabelDay, linesForDay, readWeekendPref, realTasksOn,
  toggledWeekendPref, weekendVisible, writeWeekendPref, type WeekendPref,
} from "@/lib/calendar-window";
import { RuleOrderList, type RuleGroup } from "./RuleOrderList";

// ─── Date helpers ─────────────────────────────────────────────────────────────

function getMondayOf(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00Z");
  const dow = d.getUTCDay(); // 0=Sun
  const daysBack = dow === 0 ? -6 : 1 - dow;
  return addDaysToDateStr(dateStr, daysBack);
}

function getWeekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysToDateStr(weekStart, i));
}

function getMonthBounds(monthStart: string): { start: string; end: string; days: string[] } {
  const [y, m] = monthStart.split("-").map(Number);
  // Find Monday on/before 1st of month
  const firstDay = `${y}-${String(m).padStart(2, "0")}-01`;
  const calStart = getMondayOf(firstDay);
  // Find Sunday on/after last day of month
  const lastDate = new Date(Date.UTC(y, m, 0)); // last day of month
  const lastDay = lastDate.toISOString().slice(0, 10);
  const lastDow = lastDate.getUTCDay(); // 0=Sun
  const daysToSun = lastDow === 0 ? 0 : 7 - lastDow;
  const calEnd = addDaysToDateStr(lastDay, daysToSun);

  const days: string[] = [];
  let cur = calStart;
  while (cur <= calEnd) {
    days.push(cur);
    cur = addDaysToDateStr(cur, 1);
  }
  return { start: calStart, end: calEnd, days };
}

function formatWeekRange(weekStart: string): string {
  const weekEnd = addDaysToDateStr(weekStart, 6);
  const [sy, sm, sd] = weekStart.split("-");
  const [, em, ed] = weekEnd.split("-");
  return `${sm}/${sd} – ${em}/${ed}/${sy}`;
}

function formatMonthLabel(monthStart: string): string {
  const d = new Date(monthStart + "T12:00:00Z");
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function formatCompletedAt(isoStr: string): string {
  return (
    new Date(isoStr).toLocaleString("en-US", {
      timeZone: "America/Los_Angeles",
      month: "2-digit",
      day: "2-digit",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }) + " PT"
  );
}

function daysOverdue(dueDateStr: string, today: string): number {
  const due = new Date(dueDateStr + "T12:00:00Z");
  const tod = new Date(today + "T12:00:00Z");
  return Math.max(0, Math.floor((tod.getTime() - due.getTime()) / (1000 * 60 * 60 * 24)));
}

function parseBatchLabel(label: string): { product: string; qty: string | null } {
  const match = label.match(/^(.+?)\s+\((\d+\s*\S+)\)$/);
  if (match) return { product: match[1], qty: match[2] };
  return { product: label, qty: null };
}

function isQuietTask(inst: TaskInstance): boolean {
  return inst.formKey === "pre_op" || /daily.?clean/i.test(inst.ruleTitle) || /pre-?op/i.test(inst.ruleTitle);
}

function mostUrgentStatus(insts: TaskInstance[], today: string): string | null {
  if (!insts.length) return null;
  return [...insts].sort((a, b) => {
    const pa = TASK_SORT_PRIORITY[getEffectiveStatus(a.status, a.dueDate, today)] ?? 7;
    const pb = TASK_SORT_PRIORITY[getEffectiveStatus(b.status, b.dueDate, today)] ?? 7;
    return pa - pb;
  })[0].status;
}

function statusChipColors(status: string, dueDate: string, today: string): { bg: string; text: string; border: string } {
  const p = getTaskPresentation(status, dueDate, today);
  return { bg: p.chipBg, text: p.chipText, border: p.chipBorder };
}

function dotColor(status: string, dueDate: string, today: string): string {
  return getTaskPresentation(status, dueDate, today).dotColor;
}

/** The faint line of a period task: green done, blue in progress, gray otherwise — from the shared presentation helper. */
function lineColor(inst: TaskInstance, today: string): string {
  return getTaskPresentation(inst.status, inst.dueDate, today).lineColor;
}

function formatDay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-");
  return `${m}/${d}/${y}`;
}

/** Under the calendar: what the faint lines mean. Colours come from the same helper as the lines. */
export function PeriodLineLegend({ today }: { today: string }) {
  const swatch = (status: string) => <span className={`inline-block w-4 h-1 rounded-full opacity-50 align-middle ${getTaskPresentation(status, "9999-12-31", today).lineColor}`} />;
  return (
    <p className="mt-2 text-[10px] text-gray-400 flex flex-wrap items-center gap-x-1.5" data-period-legend>
      <span>Faint line = period task (</span>
      {swatch("UPCOMING")}<span>gray: not started, </span>
      {swatch("IN_PROGRESS")}<span>blue: in progress, </span>
      {swatch("DONE")}<span>green: done)</span>
    </p>
  );
}

// ─── Chip ─────────────────────────────────────────────────────────────────────

function TaskChip({ inst, today }: { inst: TaskInstance; today: string }) {
  const c = statusChipColors(inst.status, inst.dueDate, today);
  const quiet = isQuietTask(inst);
  const batch = inst.formKey === "batch_sheet";
  const isLate = inst.completedLate && (inst.daysLate ?? 0) > 0;

  if (quiet) {
    return (
      <div className={`flex flex-col px-1.5 py-1 rounded-md text-[10px] font-medium min-h-[42px] ${c.bg} ${c.text} border ${c.border}`}>
        <div className="flex items-center gap-1">
          {/pre-?op/i.test(inst.ruleTitle)
            ? <FlaskConical className="w-2.5 h-2.5 shrink-0" />
            : <Brush className="w-2.5 h-2.5 shrink-0" />}
          <span className="truncate leading-tight">
            {/pre-?op/i.test(inst.ruleTitle) ? "Pre-Op" : "Cleaning"}
          </span>
          {isLate && <span className="ml-auto text-orange-500 font-bold text-[9px]">L</span>}
        </div>
        <FacilityTag name={inst.facilityName} />
      </div>
    );
  }

  if (batch) {
    const { product, qty } = parseBatchLabel(inst.label);
    return (
      <div className={`px-1.5 py-1 rounded-md text-[10px] font-medium min-h-[44px] border ${c.bg} ${c.text} ${c.border}`}>
        <p className="font-semibold truncate leading-tight">{product}</p>
        {qty && <p className="opacity-70 text-[9px]">{qty}</p>}
        <FacilityTag name={inst.facilityName} />
        {isLate && (
          <span className="ml-1 text-orange-500 font-bold text-[9px]">Late</span>
        )}
      </div>
    );
  }

  return (
    <div className={`px-1.5 py-1 rounded-md text-[10px] font-medium min-h-[42px] border ${c.bg} ${c.text} ${c.border}`}>
      <p className="truncate leading-tight">{inst.ruleTitle}</p>
      <FacilityTag name={inst.facilityName} />
      {isLate && <span className="mt-0.5 text-orange-500 font-bold text-[9px]">Late</span>}
    </div>
  );
}

// ─── Day cell (week view) ──────────────────────────────────────────────────────

const DOW_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function DayCell({
  date, instances, today, isToday, isPast, isCurrentMonth = true, windowBands = [], windowBandIsStart = [], onClick,
}: {
  date: string;
  instances: TaskInstance[];
  today: string;
  isToday: boolean;
  isPast: boolean;
  isCurrentMonth?: boolean;
  windowBands?: TaskInstance[];
  windowBandIsStart?: boolean[];
  onClick: () => void;
}) {
  const [, m, d] = date.split("-");
  const isWeekend = (() => {
    const dow = new Date(date + "T12:00:00Z").getUTCDay();
    return dow === 0 || dow === 6;
  })();

  const dimmed = isPast && !isToday;
  const outside = !isCurrentMonth;

  return (
    <button
      onClick={onClick}
      className={[
        "text-left rounded-xl p-2 border transition-all min-h-[90px] w-full",
        "hover:border-gray-300 hover:shadow-sm active:scale-[0.98]",
        isToday ? "border-[#C41E3A] bg-red-50/20 shadow-sm" : "",
        !isToday && isWeekend ? "bg-gray-50 border-gray-50" : "",
        !isToday && !isWeekend && dimmed ? "bg-white/60 border-gray-50" : "",
        !isToday && !isWeekend && !dimmed ? "bg-white border-gray-100" : "",
        outside ? "opacity-40" : "",
      ].filter(Boolean).join(" ")}
    >
      <p className={[
        "text-[11px] font-bold mb-1.5 leading-none",
        isToday ? "text-[#C41E3A]" : isWeekend || dimmed ? "text-gray-400" : "text-gray-500",
      ].join(" ")}>
        {m}/{d}
      </p>
      <div className="space-y-1">
        {instances.length === 0 && !isPast && (
          <span className="text-[9px] text-gray-300 italic">No tasks</span>
        )}
        {instances.map((inst) => (
          <TaskChip key={inst.id} inst={inst} today={today} />
        ))}
        {instances.length > 0 && instances.every(isQuietTask) && (
          <span className="text-[9px] text-gray-400 italic block">No batch sheets</span>
        )}
      </div>
      {/* Period lines: open tasks (gray, blue) and done ones (green). Not items — they never count as chips. */}
      {windowBands.length > 0 && (
        <div className="mt-1.5 space-y-0.5">
          {windowBands.slice(0, MAX_LINES_PER_DAY).map((inst, idx) => {
            const isStart = windowBandIsStart[idx] ?? false;
            const short = inst.ruleTitle.length > 18 ? inst.ruleTitle.slice(0, 16) + "…" : inst.ruleTitle;
            const barCls = `h-1 rounded-full opacity-50 ${lineColor(inst, today)}`;
            return isStart ? (
              <div key={inst.id} title={inst.ruleTitle} className="flex items-center gap-0.5 overflow-hidden">
                <span className="text-[8px] text-gray-400 truncate max-w-[70%] leading-none">{short}</span>
                <div className={`${barCls} flex-1`} />
              </div>
            ) : (
              <div key={inst.id} title={inst.ruleTitle} className={`${barCls} w-full`} />
            );
          })}
          {windowBands.length > MAX_LINES_PER_DAY && (
            <span className="text-[9px] text-gray-400">+{windowBands.length - MAX_LINES_PER_DAY}</span>
          )}
        </div>
      )}
    </button>
  );
}

// ─── Modals (inline, self-contained) ─────────────────────────────────────────

function SimpleModal({
  title, inst, confirmLabel, confirmClass, requireText, placeholder, onClose, onConfirm,
}: {
  title: string;
  inst: TaskInstance;
  confirmLabel: string;
  confirmClass: string;
  requireText: boolean;
  placeholder: string;
  onClose: () => void;
  /** May resolve to a message: the dialog then stays open, shows it and keeps the text as typed. */
  onConfirm: (note: string) => Promise<string | null | void> | void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = !requireText || text.trim().length >= 10;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-semibold text-gray-900">{title}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-gray-600 mb-4">
          <span className="font-medium">{inst.ruleTitle}</span>
          {inst.label && inst.label !== inst.ruleTitle && <span> — {inst.label}</span>}
        </p>
        {requireText && (
          <>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Note <span className="text-gray-400 font-normal">(min 10 characters)</span>
            </label>
            <textarea
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={placeholder}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white resize-none focus:outline-none focus:ring-2 focus:ring-[#C41E3A]"
            />
            <p className="text-xs text-gray-400 mt-1">{text.trim().length}/10</p>
          </>
        )}
        {error && (
          <p role="alert" data-dialog-error className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50">
            Cancel
          </button>
          <button
            disabled={!valid || busy}
            onClick={() => { void submitDialog(text, onConfirm, { setBusy, setError }, requireText ? 10 : 0); }}
            className={`px-4 py-2 text-sm font-medium text-white rounded-lg disabled:opacity-50 ${confirmClass}`}
          >
            {busy ? "Saving…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Dots menu ────────────────────────────────────────────────────────────────

function DotsMenu({ options }: { options: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  if (!options.length) return null;
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((v) => !v)}
        className="w-10 h-14 flex items-center justify-center rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-500 transition-colors shrink-0"
        aria-label="More options">
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-30 bg-white rounded-xl shadow-lg border border-gray-100 min-w-[160px] overflow-hidden">
          {options.map((opt) => (
            <button key={opt.label}
              onClick={() => { opt.onClick(); setOpen(false); }}
              className={`w-full text-left px-4 py-3 text-sm font-medium transition-colors ${opt.danger ? "text-red-600 hover:bg-red-50" : "text-gray-700 hover:bg-gray-50"}`}>
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Completion details of a manual task ──────────────────────────────────────

/** Who marked a manual task done, when, and the note they wrote. Shown under the task in the day panel. */
export function CompletionDetails({ inst, note }: { inst: Pick<TaskInstance, "id" | "doneByName" | "doneAt">; note?: string | null }) {
  return (
    <div className="mt-1.5 text-[11px] text-gray-500" data-completion-details={inst.id}>
      <p>
        {inst.doneByName ? `Completed by ${inst.doneByName}` : "Completed"}
        {inst.doneAt ? ` · ${formatCompletedAt(inst.doneAt)}` : ""}
      </p>
      {note && (
        <p className="mt-0.5 text-gray-700 whitespace-pre-wrap break-words" data-completion-note>
          <span className="font-medium">Note:</span> {note}
        </p>
      )}
    </div>
  );
}

// ─── Day panel task card ──────────────────────────────────────────────────────

type ProductionItem = {product_name: string; base_unit_count: number | null; base_unit_label: string | null; comments: string | null};

function PanelTaskCard({
  inst, today, role, userId, isStartable,
  startingId, actionId, isPending, productionItems, completionNote,
  onStart, onMarkDone, onMarkMissed, onSkip, onReopen, onReopenDone,
}: {
  inst: TaskInstance;
  today: string;
  role: string;
  userId: string;
  isStartable: boolean;
  startingId: string | null;
  actionId: string | null;
  isPending: boolean;
  productionItems?: ProductionItem[];
  /** The note written when this manual task was marked done, once it has been read. */
  completionNote?: string | null;
  onStart: (i: TaskInstance) => void;
  onMarkDone: (i: TaskInstance) => void;
  onMarkMissed: (i: TaskInstance) => void;
  onSkip: (i: TaskInstance) => void;
  onReopen: (i: TaskInstance) => void;
  /** Admin only: reopen a manual task that was marked done (asks for a reason). */
  onReopenDone?: (i: TaskInstance) => void;
}) {
  const isOverdue = inst.status === "OVERDUE" || inst.status === "MISSED";
  const isDone = inst.status === "DONE";
  const isAdmin = role === "ADMIN";
  const effectiveOwner = inst.ownerUserId ?? inst.ownerId;
  const isOwner = effectiveOwner === userId;
  const isManual = isManualTask(inst.formKey); // no linked form: "Mark done", never Start
  const isBusy = actionId === inst.id || isPending;
  const days = isOverdue ? daysOverdue(inst.dueDate, today) : 0;

  const batch = inst.formKey === "batch_sheet";
  const batchParsed = batch && inst.label ? parseBatchLabel(inst.label) : null;

  const panelPres = getTaskPresentation(inst.status, inst.dueDate, today);
  const borderColor = panelPres.borderColor;
  const bgColor = panelPres.bgColor;

  const dots: { label: string; onClick: () => void; danger?: boolean }[] = [];
  if (isOverdue && (isAdmin || isOwner)) dots.push({ label: "Mark as missed", onClick: () => onMarkMissed(inst), danger: true });
  if (canSkipTask(role, inst.status)) dots.push({ label: "Skip task", onClick: () => onSkip(inst) });
  if (isAdmin && ["MISSED", "SKIPPED"].includes(inst.status)) dots.push({ label: "Reopen", onClick: () => onReopen(inst) });
  if (onReopenDone && canReopenDoneTask(role, inst)) dots.push({ label: "Reopen", onClick: () => onReopenDone(inst) });

  return (
    <div className={`rounded-xl border-l-4 ${borderColor} ${bgColor} border border-l-[inherit] border-gray-100 p-4`}>
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          {isOverdue && days > 0 && (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 inline-block mb-1">
              {days} day{days !== 1 ? "s" : ""} overdue
            </span>
          )}
          {batchParsed ? (
            <>
              <p className="text-sm font-bold text-gray-900">{batchParsed.product}</p>
              {batchParsed.qty && <p className="text-xs text-gray-500">{batchParsed.qty} · Due end of day</p>}
              {(() => {
                const prodItem = productionItems?.find(p =>
                  batchParsed.product.toLowerCase().includes(p.product_name.toLowerCase()) ||
                  p.product_name.toLowerCase().includes(batchParsed.product.toLowerCase())
                );
                if (!prodItem) return null;
                const bowlInfo = [prodItem.base_unit_count, prodItem.base_unit_label].filter(Boolean).join(" ");
                return (
                  <p className="text-[11px] text-indigo-600 mt-0.5">
                    {bowlInfo && `${bowlInfo}`}
                    {prodItem.comments && ` · ${prodItem.comments}`}
                  </p>
                );
              })()}
            </>
          ) : (
            <p className="text-sm font-bold text-gray-900">{inst.ruleTitle}</p>
          )}
          {inst.label && inst.label !== inst.ruleTitle && !batchParsed && (
            <p className="text-xs text-gray-500 mt-0.5">{inst.label}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-xs text-gray-500">
            <FacilityTag name={inst.facilityName} />
            {isDone && inst.doneAt && (
              <span className="text-green-600">{formatCompletedAt(inst.doneAt)}</span>
            )}
            {inst.completedLate && (inst.daysLate ?? 0) > 0 && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-orange-100 text-orange-700">
                Late {inst.daysLate}d
              </span>
            )}
            {isAdmin && <span>Owner: {inst.ownerName}</span>}
          </div>
          {isDone && isManual && <CompletionDetails inst={inst} note={completionNote} />}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isStartable && isManual && (
            <button onClick={() => onMarkDone(inst)} disabled={isBusy}
              className="inline-flex items-center justify-center px-3 min-h-[48px] rounded-xl bg-[#C41E3A] hover:bg-[#a3172f] text-white text-xs font-semibold transition-colors disabled:opacity-50">
              Mark done
            </button>
          )}
          {isStartable && !isManual && (
            <button onClick={() => onStart(inst)} disabled={startingId === inst.id || isPending}
              className="inline-flex items-center justify-center gap-1 px-3 min-h-[48px] rounded-xl bg-[#C41E3A] hover:bg-[#a3172f] text-white text-xs font-semibold transition-colors disabled:opacity-50">
              <Play className="w-3.5 h-3.5" />
              {startingId === inst.id ? "Starting…" : inst.status === "IN_PROGRESS" ? "Continue" : "Start"}
            </button>
          )}
          {isDone && (
            <span className="text-[11px] font-semibold text-green-600 px-2 py-0.5 rounded-full bg-green-100">Done</span>
          )}
          {inst.status === "SKIPPED" && (
            <span className="text-[11px] font-semibold text-gray-500 px-2 py-0.5 rounded-full bg-gray-100">Skipped</span>
          )}
          {inst.status === "MISSED" && (
            <span className="text-[11px] font-semibold text-red-600 px-2 py-0.5 rounded-full bg-red-100">Missed</span>
          )}
          {dots.length > 0 && <DotsMenu options={dots} />}
        </div>
      </div>
    </div>
  );
}

// Tasks arrive in work order, so one rule's tasks are already next to each other
export function groupByRule(tasks: TaskInstance[]): { ruleId: string; title: string; tasks: TaskInstance[] }[] {
  const groups: { ruleId: string; title: string; tasks: TaskInstance[] }[] = [];
  for (const t of tasks) {
    const ruleId = t.ruleId ?? `title:${t.ruleTitle}`;
    const last = groups[groups.length - 1];
    if (last && last.ruleId === ruleId) last.tasks.push(t);
    else groups.push({ ruleId, title: t.ruleTitle, tasks: [t] });
  }
  return groups;
}

// ─── Day Panel ────────────────────────────────────────────────────────────────

export function DayPanel({
  date, instances, today, role, userId,
  productionItems, windowTasks = [], donePeriodTasks = [], onClose, onRefresh, onReorderRules, initialCompletionNotes,
}: {
  date: string;
  instances: TaskInstance[];
  today: string;
  role: string;
  userId: string;
  productionItems?: ProductionItem[];
  windowTasks?: TaskInstance[];
  /** Done period tasks whose window (start through due date) includes this day. */
  donePeriodTasks?: TaskInstance[];
  onClose: () => void;
  onRefresh: () => void;
  /** Admin only: persist a new rule order (applies to every day). Resolves false if it could not be saved. */
  onReorderRules?: (ruleIds: string[]) => Promise<boolean>;
  /** Completion notes already known, by task id. The panel reads the others itself. */
  initialCompletionNotes?: Record<string, string | null>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [startingId, setStartingId] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [missedInst, setMissedInst] = useState<TaskInstance | null>(null);
  const [doneInst, setDoneInst] = useState<TaskInstance | null>(null);
  const [skipInst, setSkipInst] = useState<TaskInstance | null>(null);
  const [reopenDoneInst, setReopenDoneInst] = useState<TaskInstance | null>(null);

  // The note of each manual task that was marked done: read from its COMPLETED audit row, once per task
  const [completionNotes, setCompletionNotes] = useState<Record<string, string | null>>(initialCompletionNotes ?? {});
  const doneManualIds = [...instances, ...donePeriodTasks].filter((i) => i.status === "DONE" && isManualTask(i.formKey)).map((i) => i.id).join(",");
  useEffect(() => {
    let cancelled = false;
    for (const id of doneManualIds ? doneManualIds.split(",") : []) {
      if (id in completionNotes) continue;
      fetch(`/api/task-instances/${id}/complete`)
        .then((r) => (r.ok ? r.json() : { note: null }))
        .then((d: { note?: string | null }) => { if (!cancelled) setCompletionNotes((n) => ({ ...n, [id]: d.note ?? null })); })
        .catch(() => {});
    }
    return () => { cancelled = true; };
    // Re-read only when the set of done manual tasks changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneManualIds]);
  const [err, setErr] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  async function handleReorder(ruleIds: string[]) {
    if (!onReorderRules) return;
    setReordering(true); setErr(null);
    try {
      const ok = await onReorderRules(ruleIds);
      if (!ok) setErr("Could not save the new order. It has been reset.");
    } finally { setReordering(false); }
  }

  const tomorrow = addDaysToDateStr(today, 1);
  // A task with a form can be started from today's and tomorrow's panel. A manual task has nothing to start:
  // it can be marked done on any day it is shown, as long as it is still open.
  const isStartable = (inst: TaskInstance) =>
    isManualTask(inst.formKey)
      ? OPEN_TASK_STATUSES.includes(inst.status)
      : date <= tomorrow &&
        ["OVERDUE", "DUE_TODAY", "UPCOMING", "IN_PROGRESS"].includes(inst.status);

  function dispatch() { window.dispatchEvent(new CustomEvent("task-action")); }

  async function handleStart(inst: TaskInstance) {
    setStartingId(inst.id); setErr(null);
    try {
      const isManual = isManualTask(inst.formKey); // (a manual task's row no longer offers Start)
      if (isManual) {
        const res = await fetch(`/api/task-instances/${inst.id}/start`, { method: "POST" });
        if (!res.ok) { setErr("Failed to start task."); return; }
        dispatch(); startTransition(() => router.refresh()); onRefresh();
        return;
      }
      // Form-based: navigate directly — IN_PROGRESS set on first real edit
      const entry = inst.formKey ? TASK_FORM_REGISTRY[inst.formKey] : null;
      if (entry?.href) router.push(`${entry.href(inst.id)}?taskId=${inst.id}`);
      else setErr("No form page found for this task type.");
    } catch { setErr("Unexpected error."); }
    finally { setStartingId(null); }
  }

  async function doAction(inst: TaskInstance, url: string, body: Record<string, unknown>) {
    setActionId(inst.id);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setErr((d as { error?: string }).error ?? "Failed."); return; }
      setMissedInst(null); setDoneInst(null); setSkipInst(null);
      dispatch(); startTransition(() => router.refresh()); onRefresh();
    } finally { setActionId(null); }
  }

  /**
   * "Mark done" and the admin's "Reopen" of a done manual task. Resolves to null when saved (the dialog is
   * then closed); otherwise to the message the dialog shows while it stays open with the text as typed.
   */
  async function saveOrExplain(inst: TaskInstance, request: () => Promise<string | null>, close: () => void): Promise<string | null> {
    setActionId(inst.id);
    try {
      const problem = await request();
      if (problem) return problem;
      close();
      setCompletionNotes((n) => { const next = { ...n }; delete next[inst.id]; return next; });
      dispatch(); startTransition(() => router.refresh()); onRefresh();
      return null;
    } finally { setActionId(null); }
  }

  async function handleReopen(inst: TaskInstance) {
    if (!confirm(`Reopen "${inst.ruleTitle}"?`)) return;
    setActionId(inst.id);
    try {
      const res = await fetch(`/api/task-instances/${inst.id}/reopen`, { method: "POST" });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        alert(j.error ?? "Failed to reopen");
        return;
      }
      dispatch(); startTransition(() => router.refresh()); onRefresh();
    } catch {
      alert("Network error — could not reopen task");
    } finally { setActionId(null); }
  }

  const [ddd, mon, day, year] = (() => {
    const d = new Date(date + "T12:00:00Z");
    return [
      d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
      date.split("-")[1],
      date.split("-")[2],
      date.split("-")[0],
    ];
  })();

  return (
    <>
      {missedInst && (
        <SimpleModal title="Mark as Missed" inst={missedInst} confirmLabel="Mark missed"
          confirmClass="bg-[#C41E3A] hover:bg-[#a3172f]" requireText placeholder="Explain why…"
          onClose={() => setMissedInst(null)}
          onConfirm={(r) => doAction(missedInst, `/api/task-instances/${missedInst.id}/missed`, { reason: r })} />
      )}
      {doneInst && (
        <SimpleModal title="Mark as Done" inst={doneInst} confirmLabel="Mark done"
          confirmClass="bg-[#C41E3A] hover:bg-[#a3172f]" requireText placeholder="Describe what was done…"
          onClose={() => setDoneInst(null)}
          onConfirm={(n) => saveOrExplain(doneInst, () => requestMarkDone(doneInst.id, n), () => setDoneInst(null))} />
      )}
      {reopenDoneInst && (
        <SimpleModal title="Reopen Task" inst={reopenDoneInst} confirmLabel="Reopen"
          confirmClass="bg-gray-600 hover:bg-gray-700" requireText placeholder="Explain why this task is being reopened…"
          onClose={() => setReopenDoneInst(null)}
          onConfirm={(r) => saveOrExplain(reopenDoneInst, () => requestReopenDone(reopenDoneInst.id, r), () => setReopenDoneInst(null))} />
      )}
      {skipInst && (
        <SimpleModal title="Skip Task" inst={skipInst} confirmLabel="Skip task"
          confirmClass="bg-gray-600 hover:bg-gray-700" requireText placeholder="Explain why…"
          onClose={() => setSkipInst(null)}
          onConfirm={(r) => doAction(skipInst, `/api/task-instances/${skipInst.id}/skip`, { reason: r })} />
      )}

      {/* Panel wrapper — bottom sheet on mobile, side panel on md+ */}
      <div className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end pointer-events-none">
        {/* Backdrop */}
        <div className="absolute inset-0 bg-black/30 pointer-events-auto" onClick={onClose} />

        {/* Panel */}
        <div className="relative pointer-events-auto w-full md:w-96 max-h-[78vh] md:max-h-none md:h-full bg-white rounded-t-2xl md:rounded-none shadow-2xl border-t md:border-t-0 md:border-l border-gray-200 flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 shrink-0">
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wide font-semibold">{ddd}</p>
              <p className="text-base font-bold text-gray-900">{mon}/{day}/{year}</p>
            </div>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
            {err && (
              <div className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                {err} <button onClick={() => setErr(null)} className="ml-2 font-bold">✕</button>
              </div>
            )}
            {instances.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-8">No tasks on this day.</p>
            ) : (
              <RuleOrderList
                canReorder={role === "ADMIN" && !!onReorderRules}
                busy={reordering}
                onReorder={handleReorder}
                groups={groupByRule(instances).map((g): RuleGroup => ({
                  ruleId: g.ruleId,
                  title: g.title,
                  count: g.tasks.length,
                  content: g.tasks.map((inst) => (
                    <PanelTaskCard
                      key={inst.id}
                      inst={inst}
                      today={today}
                      role={role}
                      userId={userId}
                      isStartable={isStartable(inst)}
                      startingId={startingId}
                      actionId={actionId}
                      isPending={isPending}
                      productionItems={productionItems}
                      completionNote={completionNotes[inst.id]}
                      onStart={handleStart}
                      onMarkDone={(i) => setDoneInst(i)}
                      onMarkMissed={(i) => setMissedInst(i)}
                      onSkip={(i) => setSkipInst(i)}
                      onReopen={handleReopen}
                      onReopenDone={(i) => setReopenDoneInst(i)}
                    />
                  )),
                }))}
              />
            )}
            {/* Open now — window tasks open on this date but due later */}
            {windowTasks.length > 0 && (
              <div className="mt-2 pt-2 border-t border-gray-100">
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-2">
                  Open now
                </p>
                <div className="space-y-2">
                  {windowTasks.map((inst) => {
                    const dl = (() => {
                      const due = new Date(inst.dueDate + "T12:00:00Z");
                      const tod = new Date(date + "T12:00:00Z");
                      return Math.max(0, Math.round((due.getTime() - tod.getTime()) / (1000 * 60 * 60 * 24)));
                    })();
                    return (
                      <div key={inst.id} className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2">
                        <div className="flex items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-gray-800 truncate">{inst.ruleTitle}</p>
                            <p className={`text-[11px] mt-0.5 ${dl <= 3 ? "text-amber-600 font-medium" : "text-gray-500"}`}>
                              Due {inst.dueDate.slice(5).replace("-", "/")} · {dl === 0 ? "today" : dl === 1 ? "1 day left" : `${dl} days left`}
                            </p>
                          </div>
                          {inst.status === "IN_PROGRESS" && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 shrink-0">In Progress</span>
                          )}
                          {isManualTask(inst.formKey) && OPEN_TASK_STATUSES.includes(inst.status) && (
                            <button onClick={() => setDoneInst(inst)} disabled={actionId === inst.id || isPending}
                              className="inline-flex items-center justify-center px-3 min-h-[44px] rounded-lg bg-[#C41E3A] hover:bg-[#a3172f] text-white text-xs font-semibold transition-colors disabled:opacity-50 shrink-0">
                              Mark done
                            </button>
                          )}
                          {canSkipTask(role, inst.status) && (
                            <DotsMenu options={[{ label: "Skip task", onClick: () => setSkipInst(inst) }]} />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {/* Period tasks already done — listed on every day of their window */}
            {donePeriodTasks.length > 0 && (
              <div className="mt-2 pt-2 border-t border-gray-100" data-done-period-tasks>
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-2">
                  Period tasks done
                </p>
                <div className="space-y-2">
                  {donePeriodTasks.map((inst) => {
                    const p = getTaskPresentation(inst.status, inst.dueDate, today);
                    const doneDay = doneDayOf(inst);
                    const late = inst.completedLate && (inst.daysLate ?? 0) > 0;
                    return (
                      <div key={inst.id} className={`rounded-lg border px-3 py-2 ${p.bgColor} ${p.chipBorder}`} data-done-period-task={inst.id}>
                        <div className="flex items-start gap-2">
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-gray-800 truncate">{inst.ruleTitle}</p>
                            <p className={`text-[11px] mt-0.5 font-medium ${p.chipText}`}>
                              Period task, done {doneDay ? formatDay(doneDay) : "(date not recorded)"}
                            </p>
                            <p className="text-[11px] mt-0.5 text-gray-500">
                              {inst.doneByName ? `Completed by ${inst.doneByName}` : "Completed"}
                              {inst.doneAt ? ` · ${formatCompletedAt(inst.doneAt)}` : ""}
                              {` · Due ${formatDay(inst.dueDate)}`}
                            </p>
                            {isManualTask(inst.formKey) && completionNotes[inst.id] && (
                              <p className="text-[11px] mt-0.5 text-gray-700 whitespace-pre-wrap break-words" data-completion-note>
                                <span className="font-medium">Note:</span> {completionNotes[inst.id]}
                              </p>
                            )}
                            <FacilityTag name={inst.facilityName} />
                          </div>
                          {late ? (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-orange-100 text-orange-700 shrink-0">Late {inst.daysLate}d</span>
                          ) : (
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${p.badgeBg}`}>On time</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

// ─── Main TaskCalendar ────────────────────────────────────────────────────────

interface TaskCalendarProps {
  initialInstances: TaskInstance[];
  initialWeekStart: string;
  today: string;
  role: string;
  userId: string;
  viewMode: "my" | "everyone" | "byOwner";
  selectedOwnerId: string;
  /** Which view to start in (week unless told otherwise). */
  initialView?: "week" | "month";
  /** The Fri–Sun choice to start with; the saved choice (localStorage) replaces it once the page has loaded. */
  initialWeekendPref?: WeekendPref;
}

export function TaskCalendar({
  initialInstances,
  initialWeekStart,
  today,
  role,
  userId,
  viewMode,
  selectedOwnerId,
  initialView = "week",
  initialWeekendPref = null,
}: TaskCalendarProps) {
  const [view, setView] = useState<"week" | "month">(initialView);
  const [weekStart, setWeekStart] = useState(initialWeekStart);
  const [monthStart, setMonthStart] = useState(() => {
    const [y, m] = today.split("-");
    return `${y}-${m}-01`;
  });
  const [instances, setInstances] = useState<TaskInstance[]>(initialInstances);
  const [loading, setLoading] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  // The user's own choice for the Fri–Sun columns. null = no choice: shown only when a real task falls there.
  const [weekendPref, setWeekendPref] = useState<WeekendPref>(initialWeekendPref);
  useEffect(() => {
    const saved = readWeekendPref(typeof window === "undefined" ? null : window.localStorage);
    if (saved) setWeekendPref(saved);
  }, []);
  const chooseWeekend = (pref: Exclude<WeekendPref, null>) => {
    setWeekendPref(pref);
    writeWeekendPref(typeof window === "undefined" ? null : window.localStorage, pref);
  };
  const selectedOwnerIdRef = useRef(selectedOwnerId);
  selectedOwnerIdRef.current = selectedOwnerId;
  const [outOfSyncNote, setOutOfSyncNote] = useState<"this" | "next" | null>(null);
  const productionDataRef = useRef<Map<string, Array<{product_name: string; base_unit_count: number | null; base_unit_label: string | null; comments: string | null}>>>(new Map());

  // Determine range to fetch for current view
  const currentRange = useCallback((): { from: string; to: string } => {
    if (view === "week") {
      return { from: weekStart, to: addDaysToDateStr(weekStart, 6) };
    } else {
      const { start, end } = getMonthBounds(monthStart);
      return { from: start, to: end };
    }
  }, [view, weekStart, monthStart]);

  // Fetch instances for a date range
  const fetchRange = useCallback(
    async (from: string, to: string) => {
      setLoading(true);
      try {
        const isMyOnly = viewMode === "my" || role !== "ADMIN";
        const params = new URLSearchParams({ from, to, myOnly: isMyOnly ? "1" : "0" });
        if (!isMyOnly && role === "ADMIN" && viewMode === "byOwner" && selectedOwnerIdRef.current) {
          params.set("ownerId", selectedOwnerIdRef.current);
        }
        const res = await fetch(`/api/task-instances/range?${params}`);
        if (res.ok) {
          const data: TaskInstance[] = await res.json();
          setInstances(data);
        }
      } finally {
        setLoading(false);
      }
    },
    [viewMode, role],
  );

  // Refetch when viewMode changes (after initial render)
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) { isFirstRender.current = false; return; }
    const { from, to } = currentRange();
    fetchRange(from, to);
  }, [viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Refetch when selected owner changes
  const isFirstFilterRender = useRef(true);
  useEffect(() => {
    if (isFirstFilterRender.current) { isFirstFilterRender.current = false; return; }
    const { from, to } = currentRange();
    fetchRange(from, to);
  }, [selectedOwnerId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Navigate week
  async function goWeek(delta: number) {
    const next = addDaysToDateStr(weekStart, delta * 7);
    setWeekStart(next);
    window.dispatchEvent(new CustomEvent("calendar-week-changed", { detail: { weekStart: next } }));
    await fetchRange(next, addDaysToDateStr(next, 6));
  }

  // Navigate to today's week
  async function goToday() {
    const mon = getMondayOf(today);
    setWeekStart(mon);
    window.dispatchEvent(new CustomEvent("calendar-week-changed", { detail: { weekStart: mon } }));
    if (view === "week") {
      await fetchRange(mon, addDaysToDateStr(mon, 6));
    } else {
      const [y, m] = today.split("-");
      const ms = `${y}-${m}-01`;
      setMonthStart(ms);
      const { start, end } = getMonthBounds(ms);
      await fetchRange(start, end);
    }
  }

  // Navigate month
  async function goMonth(delta: number) {
    const d = new Date(monthStart + "T12:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + delta);
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
    setMonthStart(next);
    const { start, end } = getMonthBounds(next);
    await fetchRange(start, end);
  }

  // Switch view
  async function switchView(v: "week" | "month") {
    setView(v);
    if (v === "week") {
      const mon = getMondayOf(today);
      setWeekStart(mon);
      window.dispatchEvent(new CustomEvent("calendar-week-changed", { detail: { weekStart: mon } }));
      await fetchRange(mon, addDaysToDateStr(mon, 6));
    } else {
      const [y, m] = today.split("-");
      const ms = `${y}-${m}-01`;
      setMonthStart(ms);
      const { start, end } = getMonthBounds(ms);
      await fetchRange(start, end);
    }
  }

  // Get instances for a specific day
  // Every cell and the day panel list tasks in the saved work order, whatever their status
  // A chip sits on the due date — except a done period task, shown once on the day it was completed
  const dayInstances = (date: string) => sortTasks(instances.filter((i) => chipDayOf(i) === date));

  // Panel refresh — refetch current range
  const handleRefresh = useCallback(() => {
    const { from, to } = currentRange();
    fetchRange(from, to);
  }, [currentRange, fetchRange]);

  useAutoRefresh(handleRefresh, 60_000, true);
  useCalendarSync(handleRefresh);

  // Admin drag in the day panel: show the new order at once, save it, then let every list refresh
  const router = useRouter();
  const [, startTransition] = useTransition();
  const reorderRules = useCallback(async (ruleIds: string[]): Promise<boolean> => {
    const before = instances;
    // The reordered rules trade the rank slots they already hold, so other rules keep their place
    const slots = ruleIds
      .map((id) => before.find((i) => i.ruleId === id)?.ruleSortOrder ?? null)
      .map((rank, i) => rank ?? 1_000_000 + i)
      .sort((a, b) => a - b);
    const optimistic = new Map(ruleIds.map((id, i) => [id, slots[i]]));
    setInstances((prev) => prev.map((i) => (i.ruleId && optimistic.has(i.ruleId) ? { ...i, ruleSortOrder: optimistic.get(i.ruleId)! } : i)));
    try {
      const res = await fetch("/api/task-rules/order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ruleIds }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { ranks } = (await res.json()) as { ranks: { id: string; sortOrder: number }[] };
      const saved = new Map(ranks.map((r) => [r.id, r.sortOrder]));
      setInstances((prev) => prev.map((i) => (i.ruleId && saved.has(i.ruleId) ? { ...i, ruleSortOrder: saved.get(i.ruleId)! } : i)));
      window.dispatchEvent(new CustomEvent("task-action"));
      startTransition(() => router.refresh());
      return true;
    } catch {
      setInstances(before);
      return false;
    }
  }, [instances, router]);

  // Sync with ProductionScheduleCard via window custom events
  useEffect(() => {
    const handleProductionWeek = (e: Event) => {
      const { week } = (e as CustomEvent<{week: "this" | "next"}>).detail;
      const mon = getMondayOf(today);
      const target = week === "next" ? addDaysToDateStr(mon, 7) : mon;
      setWeekStart(target);
      setView("week");
      setOutOfSyncNote(null);
      fetchRange(target, addDaysToDateStr(target, 6));
    };
    const handleProductionDataLoaded = (e: Event) => {
      const { days } = (e as CustomEvent<{days: Array<{isoDate: string; items: Array<{product_name: string; base_unit_count: number | null; base_unit_label: string | null; comments: string | null}>}>}>).detail;
      days.forEach(({ isoDate, items }) => productionDataRef.current.set(isoDate, items));
    };
    const handleProductionProductClicked = (e: Event) => {
      const { isoDate } = (e as CustomEvent<{isoDate: string}>).detail;
      const mon = getMondayOf(isoDate);
      setWeekStart(mon);
      setView("week");
      setSelectedDay(isoDate);
      fetchRange(mon, addDaysToDateStr(mon, 6));
    };
    window.addEventListener("production-week-changed", handleProductionWeek);
    window.addEventListener("production-data-loaded", handleProductionDataLoaded);
    window.addEventListener("production-product-clicked", handleProductionProductClicked);
    return () => {
      window.removeEventListener("production-week-changed", handleProductionWeek);
      window.removeEventListener("production-data-loaded", handleProductionDataLoaded);
      window.removeEventListener("production-product-clicked", handleProductionProductClicked);
    };
  }, [today, role, fetchRange]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Week view ──────────────────────────────────────────────────────────────
  const weekDays = getWeekDays(weekStart);
  const isCurrentWeek = weekStart === getMondayOf(today);
  // Only real tasks (chips) on Fri–Sun count — period lines crossing those days never do — and the user's choice always wins
  const weekendRealTasks = realTasksOn(instances, weekDays.slice(4)).length;
  const showWeekendCols = weekendVisible(weekendPref, weekendRealTasks);
  const visibleWeekDays = showWeekendCols ? weekDays : weekDays.slice(0, 4);

  // ── Month view ─────────────────────────────────────────────────────────────
  const { days: monthDays } = getMonthBounds(monthStart);
  const isCurrentMonth = monthStart === `${today.slice(0, 7)}-01`;
  const isSatSun = (d: string) => { const dow = new Date(d + "T12:00:00Z").getUTCDay(); return dow === 0 || dow === 6; };
  // The month view hides Saturday and Sunday only
  const monthWeekendRealTasks = realTasksOn(instances, monthDays.filter(isSatSun)).length;
  const showMonthWeekend = weekendVisible(weekendPref, monthWeekendRealTasks);
  const visibleMonthDays = showMonthWeekend ? monthDays : monthDays.filter(d => {
    const dow = new Date(d + "T12:00:00Z").getUTCDay();
    return dow !== 0 && dow !== 6;
  });
  const visibleDOWLabels = showMonthWeekend ? DOW_LABELS : DOW_LABELS.slice(0, 5);

  return (
    <div>
      {/* Calendar header */}
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="flex items-center gap-1">
          <button
            onClick={() => view === "week" ? goWeek(-1) : goMonth(-1)}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 transition-colors"
            aria-label="Previous"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-semibold text-gray-800 min-w-[160px] text-center">
            {view === "week" ? formatWeekRange(weekStart) : formatMonthLabel(monthStart)}
          </span>
          <button
            onClick={() => view === "week" ? goWeek(1) : goMonth(1)}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-500 transition-colors"
            aria-label="Next"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {!isCurrentWeek && view === "week" && (
            <button onClick={goToday}
              className="ml-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors">
              Today
            </button>
          )}
          {!isCurrentMonth && view === "month" && (
            <button onClick={goToday}
              className="ml-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-600 transition-colors">
              Today
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {loading && (
            <span className="text-xs text-gray-400">Loading…</span>
          )}
          {/* Fri–Sun toggle: the user's choice always wins, and it is remembered */}
          {(() => {
            const visible = view === "week" ? showWeekendCols : showMonthWeekend;
            const note = view === "week"
              ? hiddenTasksNote(visible, weekendRealTasks, "Fri-Sun")
              : hiddenTasksNote(visible, monthWeekendRealTasks, "Sat-Sun");
            return (
              <>
                {note && (
                  <button
                    onClick={() => chooseWeekend("show")}
                    data-hidden-weekend-tasks
                    title="Show those days"
                    className="px-2 py-1 text-[10px] font-semibold rounded-lg border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors"
                  >
                    {note}
                  </button>
                )}
                <button
                  onClick={() => chooseWeekend(toggledWeekendPref(visible))}
                  data-weekend-toggle={visible ? "shown" : "hidden"}
                  className={`px-2 py-1 text-[10px] font-medium rounded-lg border transition-colors ${
                    visible ? "bg-[#C41E3A] text-white border-[#C41E3A]" : "border-gray-200 text-gray-400 hover:bg-gray-50"
                  }`}
                  title={visible ? "Hide Fri–Sun" : "Show Fri–Sun"}
                >
                  {visible ? "Hide Fri–Sun" : "+ Fri–Sun"}
                </button>
              </>
            );
          })()}
          {/* Week/Month toggle */}
          <div className="flex rounded-lg border border-gray-200 overflow-hidden text-xs">
            <button
              onClick={() => switchView("week")}
              className={`px-3 py-1.5 font-medium transition-colors ${view === "week" ? "bg-[#C41E3A] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
            >
              Week
            </button>
            <button
              onClick={() => switchView("month")}
              className={`px-3 py-1.5 font-medium transition-colors ${view === "month" ? "bg-[#C41E3A] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
            >
              Month
            </button>
          </div>
        </div>
      </div>

      {/* Out-of-sync note */}
      {outOfSyncNote && view === "week" && (
        <p className="text-[10px] text-gray-400 italic mb-2">
          Production schedule shows {outOfSyncNote} week only
        </p>
      )}

      {/* Week view */}
      {view === "week" && (
        <div className="overflow-x-auto pb-1">
          <div style={{ minWidth: `${visibleWeekDays.length * 80}px` }}>
            {/* Day headers */}
            <div className="gap-1 mb-1" style={{ display: "grid", gridTemplateColumns: `repeat(${visibleWeekDays.length}, minmax(0, 1fr))` }}>
              {visibleWeekDays.map((day) => {
                const i = weekDays.indexOf(day);
                const isToday = day === today;
                const isWeekend = i >= 5;
                return (
                  <div key={day} className={`text-center text-[10px] font-bold uppercase tracking-wide py-1 ${
                    isToday ? "text-[#C41E3A]" : isWeekend ? "text-gray-400" : "text-gray-500"
                  }`}>
                    {DOW_LABELS[i]}
                  </div>
                );
              })}
            </div>
            {/* Day cells */}
            <div className="gap-1" style={{ display: "grid", gridTemplateColumns: `repeat(${visibleWeekDays.length}, minmax(0, 1fr))` }}>
              {visibleWeekDays.map((day) => {
                const windowBandsForDay = linesForDay(instances, day);
                // The label goes on the first visible day the line passes through
                const windowBandIsStart = windowBandsForDay.map((inst) => lineLabelDay(inst, visibleWeekDays) === day);
                return (
                  <DayCell
                    key={day}
                    date={day}
                    instances={dayInstances(day)}
                    today={today}
                    isToday={day === today}
                    isPast={day < today}
                    windowBands={windowBandsForDay}
                    windowBandIsStart={windowBandIsStart}
                    onClick={() => setSelectedDay(selectedDay === day ? null : day)}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Month view */}
      {view === "month" && (
        <div className="overflow-x-auto pb-1">
          <div style={{ minWidth: `${(showMonthWeekend ? 7 : 5) * 70}px` }}>
            {/* Day-of-week header */}
            <div className="gap-1 mb-1" style={{ display: "grid", gridTemplateColumns: `repeat(${showMonthWeekend ? 7 : 5}, minmax(0, 1fr))` }}>
              {visibleDOWLabels.map((label) => (
                <div key={label} className="text-center text-[10px] font-bold uppercase tracking-wide py-1 text-gray-400">
                  {label}
                </div>
              ))}
            </div>
            {/* Month grid */}
            <div className="gap-1" style={{ display: "grid", gridTemplateColumns: `repeat(${showMonthWeekend ? 7 : 5}, minmax(0, 1fr))` }}>
              {visibleMonthDays.map((day) => {
                const insts = dayInstances(day);
                const urgent = mostUrgentStatus(insts, today);
                const isToday = day === today;
                const isPast = day < today;
                const inMonth = day.slice(0, 7) === monthStart.slice(0, 7);
                const [, dm, dd] = day.split("-");
                const isWeekend = (() => {
                  const dow = new Date(day + "T12:00:00Z").getUTCDay();
                  return dow === 0 || dow === 6;
                })();

                return (
                  <button
                    key={day}
                    onClick={() => setSelectedDay(selectedDay === day ? null : day)}
                    className={[
                      "text-center rounded-xl p-1.5 min-h-[64px] border transition-all",
                      "hover:border-gray-300 hover:shadow-sm active:scale-[0.98]",
                      isToday ? "border-[#C41E3A] bg-red-50/20" : "",
                      !isToday && isWeekend ? "bg-gray-50 border-gray-50" : "",
                      !isToday && !isWeekend ? "bg-white border-gray-100" : "",
                      !inMonth ? "opacity-30" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    <p className={[
                      "text-xs font-bold mb-1",
                      isToday ? "text-[#C41E3A]" : (isPast || isWeekend) && inMonth ? "text-gray-400" : "text-gray-500",
                    ].join(" ")}>
                      {dm}/{dd}
                    </p>
                    {/* Dots */}
                    {insts.length > 0 && (
                      <div className="flex justify-center gap-0.5 flex-wrap">
                        {urgent && (
                          <span className={`inline-block w-2 h-2 rounded-full ${dotColor(urgent, day, today)}`} />
                        )}
                        {insts.length > 1 && (
                          <span className="text-[9px] text-gray-400 font-medium">{insts.length}</span>
                        )}
                      </div>
                    )}
                    {/* Period lines (month view): labelled once, on the first visible day of the grid they pass through */}
                    {(() => {
                      const bands = linesForDay(instances, day);
                      if (bands.length === 0) return null;
                      return (
                        <div className="mt-1 space-y-0.5">
                          {bands.slice(0, MAX_LINES_PER_DAY).map((inst) => {
                            // Not started keeps the slightly darker gray this small view always used
                            const tone = inst.status === "DONE" || inst.status === "IN_PROGRESS" ? lineColor(inst, today) : "bg-gray-400";
                            const bar = `h-0.5 rounded-full opacity-40 ${tone}`;
                            return lineLabelDay(inst, visibleMonthDays) === day ? (
                              <div key={inst.id} title={inst.ruleTitle} className="flex items-center gap-0.5 overflow-hidden">
                                <span className="text-[7px] text-gray-400 truncate max-w-[75%] leading-none">{inst.ruleTitle}</span>
                                <div className={`${bar} flex-1`} />
                              </div>
                            ) : (
                              <div key={inst.id} title={inst.ruleTitle} className={`${bar} w-full`} />
                            );
                          })}
                          {bands.length > MAX_LINES_PER_DAY && (
                            <span className="text-[8px] text-gray-400">+{bands.length - MAX_LINES_PER_DAY}</span>
                          )}
                        </div>
                      );
                    })()}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <PeriodLineLegend today={today} />

      {/* Day panel */}
      {selectedDay && (
        <DayPanel
          date={selectedDay}
          instances={dayInstances(selectedDay)}
          today={today}
          role={role}
          userId={userId}
          productionItems={productionDataRef.current.get(selectedDay)}
          // "Open now" in the panel: open tasks only, exactly as before
          windowTasks={linesForDay(instances, selectedDay).filter((inst) => inst.status !== "DONE")}
          donePeriodTasks={donePeriodTasksForDay(instances, selectedDay)}
          onClose={() => setSelectedDay(null)}
          onRefresh={handleRefresh}
          onReorderRules={role === "ADMIN" ? reorderRules : undefined}
        />
      )}
    </div>
  );
}

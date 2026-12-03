"use client";
import { useState, useTransition, useRef, useEffect, useMemo, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Play, AlertTriangle, X, MoreHorizontal, CheckCircle2,
  ChevronDown, ChevronUp, Brush, FlaskConical,
} from "lucide-react";
import { TASK_FORM_REGISTRY } from "@/lib/task-form-registry";
import { addDaysToDateStr } from "@/lib/pacific-time";
import { computeBannerState, type BannerState } from "@/lib/banner-state";
import { getTaskPresentation } from "@/lib/task-presentation";
import { canSkipTask } from "@/lib/task-actions";
import { sortTasks } from "@/lib/task-order";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { useCalendarSync } from "@/hooks/useCalendarSync";
import { getCompletedTaskIds } from "@/lib/completedTasks";
import { TaskCalendar } from "./TaskCalendar";
import { MANUAL_NOTE_MIN, OPEN_TASK_STATUSES, isManualTask, requestMarkDone, submitDialog } from "@/lib/manual-task";
import { requestMarkMissed, requestSkipTask, saveTaskAction, submitDialogOnce } from "@/lib/task-dialog-actions";
import { FacilityTag } from "@/components/tasks/FacilityTag";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TaskInstance {
  id: string;
  ruleTitle: string;
  facilityId: string;
  facilityName: string;
  ownerId: string;
  ownerUserId: string | null;
  ownerName: string;
  formKey: string | null;
  label: string;
  dueDate: string; // YYYY-MM-DD
  status: string;
  source: string;
  needsAdminReview: boolean;
  reviewReason: string | null;
  doneByName: string | null;
  doneAt: string | null;
  completedLate: boolean;
  daysLate: number | null;
  missedReason: string | null;
  skipReason: string | null;
  skippedByName: string | null;
  skippedAt: string | null;
  windowStart?: string | null;
  progress?: { done: number; total: number } | null;
  // Work order (see src/lib/task-order.ts)
  ruleId?: string | null;
  ruleSortOrder?: number | null;
  ruleCreatedAt?: string | null;
  sortKey?: number | null;
  createdAt?: string | null;
}

interface Props {
  instances: TaskInstance[];
  skippedInstances: TaskInstance[];
  calendarInstances: TaskInstance[];
  calendarWeekStart: string;
  windowInstances: TaskInstance[];
  role: string;
  userId: string;
  firstName: string;
  owners: { id: string; name: string }[];
  today: string; // YYYY-MM-DD
  facilitySyncInfo: { id: string; lastCalendarSyncAt: string | null; lastCalendarSyncError: string | null }[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getPacificGreeting(firstName: string): string {
  const h = parseInt(
    new Date().toLocaleString("en-US", {
      timeZone: "America/Los_Angeles",
      hour: "numeric",
      hour12: false,
    }),
    10,
  );
  const salutation = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  return `${salutation}, ${firstName}`;
}

function formatBigDate(today: string): string {
  const [y, m, d] = today.split("-");
  const dt = new Date(`${today}T12:00:00Z`);
  const weekday = dt.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return `${weekday}, ${m}/${d}/${y}`;
}

function formatDueDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-");
  return `${m}/${d}/${y}`;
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
  return (
    inst.formKey === "pre_op" ||
    /daily.?clean/i.test(inst.ruleTitle) ||
    /pre-?op/i.test(inst.ruleTitle)
  );
}

// ─── Modals ───────────────────────────────────────────────────────────────────

export function MarkDoneModal({
  inst,
  onClose,
  onConfirm,
  initialNote = "",
  initialError = null,
}: {
  inst: TaskInstance;
  onClose: () => void;
  /** Resolves to null when the task was marked done, or to the message to show when it was not. */
  onConfirm: (note: string) => Promise<string | null>;
  /** A note to start from, and a message to start with (a draft being restored). */
  initialNote?: string;
  initialError?: string | null;
}) {
  const [note, setNote] = useState(initialNote);
  const [submitting, setSubmitting] = useState(false);
  // When saving fails the dialog stays open, with the note as typed and this message
  const [error, setError] = useState<string | null>(initialError);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-gray-900">Mark as Done</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-gray-600 mb-1">
          <span className="font-medium">{inst.ruleTitle}</span>
          {inst.label && <span> — {inst.label}</span>}
          <span> (due {formatDueDate(inst.dueDate)})</span>
        </p>
        <label className="block text-sm font-medium text-gray-700 mt-4 mb-1">
          Completion note <span className="text-gray-400 font-normal">(min 10 characters)</span>
        </label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#C41E3A]"
          placeholder="Describe what was done…"
        />
        <p className="text-xs text-gray-400 mt-1">{note.trim().length}/10 minimum</p>
        {error && (
          <p role="alert" data-mark-done-error className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50">
            Cancel
          </button>
          <button
            onClick={() => { void submitDialog(note, onConfirm, { setBusy: setSubmitting, setError }); }}
            disabled={note.trim().length < MANUAL_NOTE_MIN || submitting}
            className="px-4 py-2 text-sm font-medium text-white bg-[#C41E3A] hover:bg-[#a3172f] rounded-lg disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Mark as Done"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SkipModal({
  inst,
  onClose,
  onConfirm,
  initialReason = "",
  initialError = null,
}: {
  inst: TaskInstance;
  onClose: () => void;
  /** Resolves to null when the task was skipped, or to the message to show when it was not. */
  onConfirm: (reason: string) => Promise<string | null>;
  /** A reason to start from, and a message to start with (a draft being restored). */
  initialReason?: string;
  initialError?: string | null;
}) {
  const [reason, setReason] = useState(initialReason);
  const [submitting, setSubmitting] = useState(false);
  // When saving fails the dialog stays open, with the reason as typed and this message
  const [error, setError] = useState<string | null>(initialError);
  const sending = useRef(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-gray-900">Skip Task</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-gray-600 mb-1">
          <span className="font-medium">{inst.ruleTitle}</span>
          {inst.label && <span> — {inst.label}</span>}
        </p>
        <label className="block text-sm font-medium text-gray-700 mt-4 mb-1">
          Reason <span className="text-gray-400 font-normal">(min 10 characters)</span>
        </label>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#C41E3A]"
          placeholder="Explain why this task is being skipped…"
        />
        <p className="text-xs text-gray-400 mt-1">{reason.trim().length}/10 minimum</p>
        {error && (
          <p role="alert" data-dialog-error className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50">Cancel</button>
          <button
            onClick={() => { void submitDialogOnce(sending, reason, onConfirm, { setBusy: setSubmitting, setError }); }}
            disabled={reason.trim().length < 10 || submitting}
            className="px-4 py-2 text-sm font-medium text-white bg-[#C41E3A] hover:bg-[#a3172f] rounded-lg disabled:opacity-50"
          >
            {submitting ? "Skipping…" : "Skip task"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MarkMissedModal({
  inst,
  onClose,
  onConfirm,
  initialReason = "",
  initialError = null,
}: {
  inst: TaskInstance;
  onClose: () => void;
  /** Resolves to null when the task was marked as missed, or to the message to show when it was not. */
  onConfirm: (reason: string) => Promise<string | null>;
  /** A reason to start from, and a message to start with (a draft being restored). */
  initialReason?: string;
  initialError?: string | null;
}) {
  const [reason, setReason] = useState(initialReason);
  const [submitting, setSubmitting] = useState(false);
  // When saving fails the dialog stays open, with the reason as typed and this message
  const [error, setError] = useState<string | null>(initialError);
  const sending = useRef(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-gray-900">Mark as Missed</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <p className="text-sm text-gray-600 mb-1">
          <span className="font-medium">{inst.ruleTitle}</span>
          {inst.label && <span> — {inst.label}</span>}
        </p>
        <label className="block text-sm font-medium text-gray-700 mt-4 mb-1">
          Reason <span className="text-gray-400 font-normal">(min 10 characters)</span>
        </label>
        <textarea
          ref={textRef}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white text-gray-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#C41E3A]"
          placeholder="Explain why this task was missed…"
        />
        <p className="text-xs text-gray-400 mt-1">{reason.trim().length}/10 minimum</p>
        {error && (
          <p role="alert" data-dialog-error className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 mt-4">
          <button onClick={onClose} className="px-4 py-2 text-sm text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50">Cancel</button>
          <button
            onClick={() => { void submitDialogOnce(sending, reason, onConfirm, { setBusy: setSubmitting, setError }); }}
            disabled={reason.trim().length < 10 || submitting}
            className="px-4 py-2 text-sm font-medium text-white bg-[#C41E3A] hover:bg-[#a3172f] rounded-lg disabled:opacity-50"
          >
            {submitting ? "Marking…" : "Mark as Missed"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Hero Header ──────────────────────────────────────────────────────────────

function HeroHeader({
  today,
  firstName,
  bannerState,
  teamOverdueCount,
}: {
  today: string;
  firstName: string;
  bannerState: BannerState;
  teamOverdueCount: number;
}) {
  const [greeting, setGreeting] = useState("");
  useEffect(() => { setGreeting(getPacificGreeting(firstName)); }, [firstName]);

  const isSuccess = bannerState.kind === "success";
  const isOverdue = bannerState.kind === "overdue";
  const isStale = bannerState.kind === "staleSync";

  const cardClass = isSuccess
    ? "bg-green-50 border-green-200"
    : isOverdue
    ? "bg-red-50 border-red-200"
    : isStale
    ? "bg-amber-50 border-amber-200"
    : "bg-white border-gray-200 shadow-sm";

  let summaryEl: ReactNode = null;
  let progressBar: ReactNode = null;
  let badge: ReactNode = null;

  if (bannerState.kind === "success") {
    summaryEl = <span className="text-green-700 font-medium">All tasks complete.</span>;
    badge = (
      <div className="flex items-center gap-2 mt-3 text-green-700">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        <span className="text-sm font-semibold">All done for today.</span>
      </div>
    );
  } else if (bannerState.kind === "inProgress") {
    const { done, total, remaining } = bannerState;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    summaryEl = (
      <span className="text-gray-600">
        {done} of {total} done, {remaining} remaining
      </span>
    );
    progressBar = (
      <div className="flex items-center gap-2">
        <div className="w-24 md:w-32 h-2 rounded-full bg-gray-100 overflow-hidden">
          <div className="h-full rounded-full transition-all bg-[#C41E3A]" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-xs font-medium tabular-nums text-gray-500">{done}/{total}</span>
      </div>
    );
  } else if (bannerState.kind === "overdue") {
    summaryEl = (
      <span className="text-red-600 font-medium">
        {bannerState.count} task{bannerState.count !== 1 ? "s" : ""} overdue
      </span>
    );
  } else if (bannerState.kind === "noTasks") {
    summaryEl = (
      <span className="text-gray-500">
        No tasks today.
        {bannerState.nextTask && (
          <> Next: {formatDueDate(bannerState.nextTask.dueDate)}, {bannerState.nextTask.ruleTitle}</>
        )}
      </span>
    );
  } else if (bannerState.kind === "closed") {
    const { done, missed, skipped } = bannerState;
    const parts: string[] = [];
    if (done > 0) parts.push(`${done} done`);
    if (missed > 0) parts.push(`${missed} missed`);
    if (skipped > 0) parts.push(`${skipped} skipped`);
    summaryEl = <span className="text-gray-600">Today: {parts.join(", ")}</span>;
  } else if (bannerState.kind === "staleSync") {
    summaryEl = <span className="text-amber-700 font-medium">Schedule may be incomplete — calendar sync is overdue.</span>;
  }

  return (
    <div className={`rounded-2xl mb-6 p-5 md:p-6 border transition-colors ${cardClass}`}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        {/* Left: greeting + date + summary */}
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-medium mb-0.5 ${isSuccess ? "text-green-700" : "text-gray-500"}`}>
            {greeting || `Hello, ${firstName}`}
          </p>
          <p className={`text-xl md:text-2xl font-bold mb-1 ${isSuccess ? "text-green-900" : "text-gray-900"}`}>
            {formatBigDate(today)}
          </p>
          <p className="text-sm">{summaryEl}</p>
        </div>

        {/* Right: progress bar */}
        {progressBar && (
          <div className="flex flex-col items-end gap-3 shrink-0">
            {progressBar}
          </div>
        )}
      </div>

      {badge}

      {/* Admin My Tasks — team overdue line */}
      {teamOverdueCount > 0 && (
        <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100">
          <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0" />
          <span className="text-xs text-red-600 font-medium">
            Team: {teamOverdueCount} overdue
          </span>
        </div>
      )}
    </div>
  );
}

// ─── Large Task Card ──────────────────────────────────────────────────────────

function DotsMenu({ options }: { options: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function close(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-10 h-14 flex items-center justify-center rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-500 transition-colors shrink-0"
        aria-label="More options"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-30 bg-white rounded-xl shadow-lg border border-gray-100 min-w-[160px] overflow-hidden">
          {options.map((opt) => (
            <button
              key={opt.label}
              onClick={() => { opt.onClick(); setOpen(false); }}
              className={`w-full text-left px-4 py-3 text-sm font-medium transition-colors ${opt.danger ? "text-red-600 hover:bg-red-50" : "text-gray-700 hover:bg-gray-50"}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function HeroTaskCard({
  inst,
  isNext,
  today,
  role,
  userId,
  startingId,
  actionId,
  isPending,
  onStart,
  onMarkDone,
  onMarkMissed,
  onSkip,
}: {
  inst: TaskInstance;
  isNext: boolean;
  today: string;
  role: string;
  userId: string;
  startingId: string | null;
  actionId: string | null;
  isPending: boolean;
  onStart: (inst: TaskInstance) => void;
  onMarkDone: (inst: TaskInstance) => void;
  onMarkMissed: (inst: TaskInstance) => void;
  onSkip: (inst: TaskInstance) => void;
}) {
  const pres = getTaskPresentation(inst.status, inst.dueDate, today);
  const { effectiveStatus, label: presLabel, badgeBg, borderColor, bgColor } = pres;
  const isOverdue = effectiveStatus === "OVERDUE" || effectiveStatus === "MISSED";
  const isDueToday = effectiveStatus === "DUE_TODAY";
  const isInProgress = effectiveStatus === "IN_PROGRESS";
  const isBusy = actionId === inst.id || isPending;
  const isAdmin = role === "ADMIN";
  const effectiveOwner = inst.ownerUserId ?? inst.ownerId;
  const isOwner = effectiveOwner === userId;
  const isManual = isManualTask(inst.formKey); // no linked form: "Mark done", never Start
  const isBatchSheet = inst.formKey === "batch_sheet";
  const isQuiet = isQuietTask(inst);
  const days = isOverdue ? daysOverdue(inst.dueDate, today) : 0;
  const isStartable = ["OVERDUE", "DUE_TODAY", "UPCOMING", "IN_PROGRESS"].includes(inst.status);

  // Dots menu options
  const dotsOptions: { label: string; onClick: () => void; danger?: boolean }[] = [];
  if (isOverdue && (isAdmin || isOwner)) {
    dotsOptions.push({ label: "Mark as missed", onClick: () => onMarkMissed(inst), danger: true });
  }
  if (canSkipTask(role, inst.status)) {
    dotsOptions.push({ label: "Skip task", onClick: () => onSkip(inst) });
  }

  // Batch sheet label parsing
  const batchParsed = isBatchSheet && inst.label ? parseBatchLabel(inst.label) : null;

  return (
    <div
      className={`rounded-xl border-l-4 ${borderColor} ${bgColor} border border-l-[inherit] border-gray-100 p-4 md:p-5 transition-shadow hover:shadow-sm`}
    >
      <div className="flex items-start gap-3">
        {/* Icon for quiet tasks */}
        {isQuiet && (
          <div className="shrink-0 mt-1">
            {/pre-?op/i.test(inst.ruleTitle) ? (
              <FlaskConical className="w-4 h-4 text-gray-400" />
            ) : (
              <Brush className="w-4 h-4 text-gray-400" />
            )}
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            {isNext && (
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#C41E3A] text-white">
                Next up
              </span>
            )}
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${badgeBg}`}
            >
              {isOverdue
                ? days > 0
                  ? `${days} day${days !== 1 ? "s" : ""} overdue`
                  : presLabel
                : presLabel}
            </span>
            {inst.needsAdminReview && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-100 text-red-700 shrink-0">
                <AlertTriangle className="w-3 h-3" />
                Needs review
              </span>
            )}
          </div>

          {/* Title */}
          {isBatchSheet && batchParsed ? (
            <>
              <p className="text-base font-bold text-gray-900 leading-tight">{batchParsed.product}</p>
              {batchParsed.qty && (
                <p className="text-xs text-gray-500 mt-0.5">{batchParsed.qty} · Due end of day</p>
              )}
            </>
          ) : (
            <>
              <p className={`text-base font-bold text-gray-900 leading-tight ${isQuiet ? "text-gray-700" : ""}`}>
                {inst.ruleTitle}
              </p>
              {inst.label && inst.label !== inst.ruleTitle && (
                <p className="text-xs text-gray-500 mt-0.5">{inst.label}</p>
              )}
              {isDueToday && (
                <p className="text-xs text-amber-600 mt-0.5">Due end of day</p>
              )}
            </>
          )}

          {/* Facility + owner */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1.5 text-xs text-gray-500">
            <FacilityTag name={inst.facilityName} />
            {isAdmin && <span>Owner: {inst.ownerName}</span>}
            {inst.doneByName && <span>Done by {inst.doneByName}</span>}
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isStartable && isManual && (
            <button
              onClick={() => onMarkDone(inst)}
              disabled={isBusy}
              className="inline-flex items-center justify-center px-4 min-h-[56px] rounded-xl bg-[#C41E3A] hover:bg-[#a3172f] text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              Mark done
            </button>
          )}
          {isStartable && !isManual && (
            <button
              onClick={() => onStart(inst)}
              disabled={startingId === inst.id || isPending}
              className="inline-flex items-center justify-center gap-1.5 px-4 min-h-[56px] rounded-xl bg-[#C41E3A] hover:bg-[#a3172f] text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              {startingId === inst.id ? "Starting…" : isInProgress ? "Continue" : "Start"}
            </button>
          )}
          {dotsOptions.length > 0 && (
            <DotsMenu options={dotsOptions} />
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Skipped task row ─────────────────────────────────────────────────────────

function SkippedTaskRow({
  inst,
  actionId,
  isPending,
  onReopen,
}: {
  inst: TaskInstance;
  actionId: string | null;
  isPending: boolean;
  onReopen: (inst: TaskInstance) => void;
}) {
  const isBusy = actionId === inst.id || isPending;
  const skippedBy = inst.skippedByName?.trim() || "System";
  const skippedWhen = inst.skippedAt ? formatCompletedAt(inst.skippedAt) : "";

  return (
    <div className="flex items-start gap-3 px-4 py-3 border-b last:border-b-0 border-gray-100">
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-0.5">
          <span className="font-medium text-sm text-gray-900">{inst.ruleTitle}</span>
          <FacilityTag name={inst.facilityName} />
        </div>
        {inst.label && (
          <p className="text-xs text-gray-500 mb-0.5">{inst.label}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
          <span>Due {formatDueDate(inst.dueDate)}</span>
          {inst.skipReason && <span>Reason: {inst.skipReason}</span>}
          <span>Skipped by {skippedBy}</span>
          {skippedWhen && <span>{skippedWhen}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-500">
          Skipped
        </span>
        <button
          onClick={() => onReopen(inst)}
          disabled={isBusy}
          className="inline-flex items-center px-2.5 min-h-[44px] rounded-lg border border-blue-300 text-blue-700 hover:bg-blue-50 text-xs font-medium transition-colors disabled:opacity-50 shrink-0"
        >
          Reopen
        </button>
      </div>
    </div>
  );
}

// ─── Window task card ────────────────────────────────────────────────────────

function WindowTaskCard({
  inst,
  today,
  role,
  startingId,
  isPending,
  onStart,
  onMarkDone,
  onSkip,
}: {
  inst: TaskInstance;
  today: string;
  role: string;
  startingId: string | null;
  isPending: boolean;
  onStart: (inst: TaskInstance) => void;
  onMarkDone: (inst: TaskInstance) => void;
  onSkip: (inst: TaskInstance) => void;
}) {
  const dueDate = inst.dueDate;
  const isManual = isManualTask(inst.formKey);
  const dl = (() => {
    const due = new Date(dueDate + "T12:00:00Z");
    const tod = new Date(today + "T12:00:00Z");
    return Math.max(0, Math.round((due.getTime() - tod.getTime()) / (1000 * 60 * 60 * 24)));
  })();
  const isStarting = startingId === inst.id;
  const isBusy = isStarting || isPending;
  const isInProgress = inst.status === "IN_PROGRESS";

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-0.5">
          <span className="font-semibold text-sm text-gray-900">{inst.ruleTitle}</span>
          <FacilityTag name={inst.facilityName} />
          {isInProgress && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-100 text-blue-700">
              In Progress
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500 mt-1">
          <span>
            Due {formatDueDate(dueDate)}
            {" · "}
            <span className={dl <= 3 ? "text-amber-600 font-medium" : ""}>
              {dl === 0 ? "today" : dl === 1 ? "1 day left" : `${dl} days left`}
            </span>
          </span>
          {inst.progress && (
            <span className="text-gray-500">
              {inst.progress.done}/{inst.progress.total} items done
            </span>
          )}
        </div>
        {inst.progress && inst.progress.total > 0 && (
          <div className="mt-2 w-full bg-gray-100 rounded-full h-1.5 overflow-hidden">
            <div
              className="bg-green-500 h-full rounded-full transition-all"
              style={{ width: `${Math.round((inst.progress.done / inst.progress.total) * 100)}%` }}
            />
          </div>
        )}
      </div>
      {isManual ? (
        // A manual task has nothing to start: it can be marked done as soon as it is open
        OPEN_TASK_STATUSES.includes(inst.status) && (
          <button
            onClick={() => onMarkDone(inst)}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg bg-[#C41E3A] text-white text-sm font-medium hover:bg-[#a8172e] transition-colors disabled:opacity-50 shrink-0"
          >
            Mark done
          </button>
        )
      ) : (
      <button
        onClick={() => onStart(inst)}
        disabled={isBusy}
        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg bg-[#C41E3A] text-white text-sm font-medium hover:bg-[#a8172e] transition-colors disabled:opacity-50 shrink-0"
      >
        <Play className="w-3.5 h-3.5" />
        {isInProgress ? "Continue" : "Start"}
      </button>
      )}
      {canSkipTask(role, inst.status) && (
        <DotsMenu options={[{ label: "Skip task", onClick: () => onSkip(inst) }]} />
      )}
    </div>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────────

export function MyTasksClient({
  instances: propInstances,
  skippedInstances,
  calendarInstances,
  calendarWeekStart,
  windowInstances,
  role,
  userId,
  firstName,
  owners,
  today,
  facilitySyncInfo,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [optimisticDoneIds] = useState<Set<string>>(() => getCompletedTaskIds());
  const instances = useMemo(
    () => {
      if (optimisticDoneIds.size === 0) return propInstances;
      return propInstances.map((i) => optimisticDoneIds.has(i.id) ? { ...i, status: "DONE" } : i);
    },
    [propInstances, optimisticDoneIds],
  );

  const [viewMode, setViewMode] = useState<"my" | "everyone" | "byOwner">(() => {
    try { return (sessionStorage.getItem("adminViewMode") as "my" | "everyone" | "byOwner") ?? (role === "ADMIN" ? "my" : "everyone"); }
    catch { return role === "ADMIN" ? "my" : "everyone"; }
  });
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>(() => {
    try { return sessionStorage.getItem("adminSelectedOwner") ?? ""; }
    catch { return ""; }
  });
  useEffect(() => { try { sessionStorage.setItem("adminViewMode", viewMode); } catch {} }, [viewMode]);
  useEffect(() => { try { sessionStorage.setItem("adminSelectedOwner", selectedOwnerId); } catch {} }, [selectedOwnerId]);

  const [expandedSkipped, setExpandedSkipped] = useState(false);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [missedModalInst, setMissedModalInst] = useState<TaskInstance | null>(null);
  const [doneModalInst, setDoneModalInst] = useState<TaskInstance | null>(null);
  const [skipModalInst, setSkipModalInst] = useState<TaskInstance | null>(null);

  const tomorrow = addDaysToDateStr(today, 1);

  // Owner chips — built from all instances so counts are always accurate
  const ownerChips: { id: string; name: string; open: number; hasOverdue: boolean }[] = [];
  if (role === "ADMIN") {
    const map = new Map<string, { name: string; open: number; hasOverdue: boolean }>();
    for (const inst of instances) {
      const eid = inst.ownerUserId ?? inst.ownerId;
      const isOpen = inst.status !== "DONE" && inst.status !== "SKIPPED";
      const isOverdue = inst.status === "OVERDUE" || inst.status === "MISSED";
      const ex = map.get(eid);
      if (ex) { if (isOpen) ex.open++; if (isOverdue) ex.hasOverdue = true; }
      else map.set(eid, { name: inst.ownerName, open: isOpen ? 1 : 0, hasOverdue: isOverdue });
    }
    map.forEach((v, k) => ownerChips.push({ id: k, ...v }));
    ownerChips.sort((a, b) => a.name.localeCompare(b.name));
  }

  const filtered = instances.filter((i) => {
    if (role !== "ADMIN") return true;
    if (viewMode === "my") return (i.ownerUserId ?? i.ownerId) === userId;
    if (viewMode === "byOwner" && selectedOwnerId) return (i.ownerUserId ?? i.ownerId) === selectedOwnerId;
    return true;
  });

  const filteredSkipped = skippedInstances.filter((i) => {
    if (role !== "ADMIN") return true;
    if (viewMode === "byOwner" && selectedOwnerId) return (i.ownerUserId ?? i.ownerId) === selectedOwnerId;
    return true;
  });

  const filteredWindowInstances = windowInstances.filter((i) => {
    if (role !== "ADMIN") return true;
    if (viewMode === "my") return (i.ownerUserId ?? i.ownerId) === userId;
    if (viewMode === "byOwner" && selectedOwnerId) return (i.ownerUserId ?? i.ownerId) === selectedOwnerId;
    return true;
  });

  // Open past-due: OVERDUE status, MISSED on past date, or any open instance with past date
  const isPastDue = (i: TaskInstance) =>
    i.status === "OVERDUE" ||
    (i.status === "MISSED" && i.dueDate < today) ||
    (["UPCOMING", "DUE_TODAY", "IN_PROGRESS"].includes(i.status) && i.dueDate < today);
  const overdue = sortTasks(filtered.filter(isPastDue));
  // Open today: DUE_TODAY + UPCOMING-with-today-date (cron may not have promoted yet)
  const dueToday = filtered.filter((i) =>
    i.status === "DUE_TODAY" || (i.status === "UPCOMING" && i.dueDate === today)
  );
  const inProgress = filtered.filter((i) => i.status === "IN_PROGRESS" && !isPastDue(i));
  // Upcoming: only future-dated UPCOMING (excludes today's)
  const upcoming = sortTasks(filtered.filter((i) => i.status === "UPCOMING" && i.dueDate > today));

  // Earlier days first (each in work order), then today's tasks in work order.
  // A task that has been started keeps its place — it does not drop below the ones still due.
  const activeTodayCards = [...overdue, ...sortTasks([...dueToday, ...inProgress])];
  const nextUpcoming = upcoming[0] ?? null;

  // Sync staleness: any facility in-scope with no sync in 24h or a sync error
  const filteredFacilityIds = new Set(filtered.map((i) => i.facilityId));
  const syncStale = facilitySyncInfo.some((f) => {
    if (!filteredFacilityIds.has(f.id)) return false;
    if (f.lastCalendarSyncError) return true;
    if (!f.lastCalendarSyncAt) return true;
    return Date.now() - new Date(f.lastCalendarSyncAt).getTime() > 24 * 60 * 60 * 1000;
  });

  // Team overdue for admin My Tasks view: all instances, not just filtered
  const teamOverdueCount =
    role === "ADMIN" && viewMode === "my"
      ? instances.filter(
          (i) =>
            i.status === "OVERDUE" ||
            (i.status === "MISSED" && i.dueDate < today) ||
            (["UPCOMING", "DUE_TODAY", "IN_PROGRESS"].includes(i.status) && i.dueDate < today)
        ).length
      : 0;

  const bannerState = computeBannerState({
    today,
    instances: filtered,
    skippedInstances: filteredSkipped,
    nextUpcoming: nextUpcoming ? { dueDate: nextUpcoming.dueDate, ruleTitle: nextUpcoming.ruleTitle } : null,
    syncStale,
  });

  function dispatchTaskAction() {
    window.dispatchEvent(new CustomEvent("task-action"));
  }

  useAutoRefresh(() => startTransition(() => router.refresh()), 60_000, true);
  useCalendarSync(() => startTransition(() => router.refresh()));

  async function handleStart(inst: TaskInstance) {
    setStartingId(inst.id);
    setStartError(null);
    try {
      const isManual = isManualTask(inst.formKey);
      if (isManual) {
        // Manual tasks: set IN_PROGRESS immediately (no form to edit). Their cards no longer offer Start.
        const res = await fetch(`/api/task-instances/${inst.id}/start`, { method: "POST" });
        if (!res.ok) { setStartError("Failed to start task. Please try again."); return; }
        dispatchTaskAction();
        startTransition(() => router.refresh());
        return;
      }
      // Form-based tasks: navigate directly — IN_PROGRESS is set on the first real edit
      const entry = inst.formKey ? TASK_FORM_REGISTRY[inst.formKey] : null;
      const href = entry?.href(inst.id) ?? null;
      if (href) {
        router.push(`${href}?taskId=${inst.id}`);
      } else {
        setStartError("No form page found for this task type.");
      }
    } catch {
      setStartError("An unexpected error occurred.");
    } finally {
      setStartingId(null);
    }
  }

  /** Marks an overdue task as missed. Resolves to null when saved; otherwise to the message the dialog shows while it stays open. */
  async function handleMarkMissed(inst: TaskInstance, reason: string): Promise<string | null> {
    setActionId(inst.id);
    try {
      return await saveTaskAction(() => requestMarkMissed(inst.id, reason), () => {
        setMissedModalInst(null);
        dispatchTaskAction();
        startTransition(() => router.refresh());
      });
    } finally {
      setActionId(null);
    }
  }

  /** Skips a task (admin). Resolves to null when saved; otherwise to the message the dialog shows while it stays open. */
  async function handleSkip(inst: TaskInstance, reason: string): Promise<string | null> {
    setActionId(inst.id);
    try {
      return await saveTaskAction(() => requestSkipTask(inst.id, reason), () => {
        setSkipModalInst(null);
        dispatchTaskAction();
        startTransition(() => router.refresh());
      });
    } finally {
      setActionId(null);
    }
  }

  /** Marks a manual task done. Resolves to null when saved; otherwise to the message the dialog shows while it stays open. */
  async function handleMarkDone(inst: TaskInstance, note: string): Promise<string | null> {
    setActionId(inst.id);
    try {
      const problem = await requestMarkDone(inst.id, note);
      if (problem) return problem; // not saved: the dialog stays open with the note
      setDoneModalInst(null);
      dispatchTaskAction();
      startTransition(() => router.refresh());
      return null;
    } finally {
      setActionId(null);
    }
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
      dispatchTaskAction();
      startTransition(() => router.refresh());
    } catch {
      alert("Network error — could not reopen task");
    } finally {
      setActionId(null);
    }
  }

  return (
    <>
      {/* Modals */}
      {doneModalInst && (
        <MarkDoneModal
          inst={doneModalInst}
          onClose={() => setDoneModalInst(null)}
          onConfirm={(note) => handleMarkDone(doneModalInst, note)}
        />
      )}
      {missedModalInst && (
        <MarkMissedModal
          inst={missedModalInst}
          onClose={() => setMissedModalInst(null)}
          onConfirm={(reason) => handleMarkMissed(missedModalInst, reason)}
        />
      )}
      {skipModalInst && (
        <SkipModal
          inst={skipModalInst}
          onClose={() => setSkipModalInst(null)}
          onConfirm={(reason) => handleSkip(skipModalInst, reason)}
        />
      )}

      {startError && (
        <div className="mb-3 flex items-center gap-2 rounded-lg bg-red-50 border border-red-200 px-4 py-2.5 text-sm text-red-700">
          <span>{startError}</span>
          <button onClick={() => setStartError(null)} className="ml-auto text-red-400 hover:text-red-600">✕</button>
        </div>
      )}

      <div id="my-tasks" className="max-w-5xl mb-6">
        {/* Admin view control */}
        {role === "ADMIN" && (
          <div className="mb-4">
            <div className="flex items-center gap-3 flex-wrap mb-2">
              <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden text-xs">
                {(["my", "everyone", "byOwner"] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => {
                      setViewMode(mode);
                      if (mode === "byOwner" && !selectedOwnerId && ownerChips.length > 0) {
                        setSelectedOwnerId(ownerChips[0].id);
                      }
                    }}
                    className={`px-3 py-1.5 font-medium transition-colors ${viewMode === mode ? "bg-[#C41E3A] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
                  >
                    {mode === "my" ? "My Tasks" : mode === "everyone" ? "Everyone" : "By Owner"}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-gray-400 italic">
                {viewMode === "my" ? "Showing: your tasks"
                  : viewMode === "everyone" ? "Showing: everyone's tasks"
                  : `Showing: ${ownerChips.find((c) => c.id === selectedOwnerId)?.name ?? "..."}'s tasks`}
              </span>
            </div>

            {/* Owner chips — only in By Owner mode */}
            {viewMode === "byOwner" && ownerChips.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {ownerChips.map((chip) => (
                  <button
                    key={chip.id}
                    onClick={() => setSelectedOwnerId(chip.id)}
                    className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
                      selectedOwnerId === chip.id
                        ? "bg-[#C41E3A] text-white border-[#C41E3A]"
                        : "bg-white text-gray-700 border-gray-200 active:bg-gray-100"
                    }`}
                  >
                    {chip.hasOverdue && (
                      <span className={`w-2 h-2 rounded-full shrink-0 ${selectedOwnerId === chip.id ? "bg-white" : "bg-red-500"}`} />
                    )}
                    <span>{chip.name}</span>
                    <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full leading-none ${selectedOwnerId === chip.id ? "bg-white/25 text-white" : "bg-gray-100 text-gray-600"}`}>
                      {chip.open}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Empty state for By Owner with no open tasks */}
            {viewMode === "byOwner" && selectedOwnerId && ownerChips.find((c) => c.id === selectedOwnerId)?.open === 0 && (
              <p className="text-sm text-gray-400 italic mt-1">
                No open tasks for {ownerChips.find((c) => c.id === selectedOwnerId)?.name}.
              </p>
            )}
          </div>
        )}

        {/* Hero header */}
        <HeroHeader
          today={today}
          firstName={firstName}
          bannerState={bannerState}
          teamOverdueCount={teamOverdueCount}
        />

        {/* Task cards: overdue + due today + in progress */}
        {activeTodayCards.length > 0 && (
          <div className="space-y-3 mb-4">
            {activeTodayCards.map((inst, idx) => (
              <HeroTaskCard
                key={inst.id}
                inst={inst}
                isNext={idx === 0}
                today={today}
                role={role}
                userId={userId}
                startingId={startingId}
                actionId={actionId}
                isPending={isPending}
                onStart={handleStart}
                onMarkDone={(i) => setDoneModalInst(i)}
                onMarkMissed={(i) => setMissedModalInst(i)}
                onSkip={(i) => setSkipModalInst(i)}
              />
            ))}
          </div>
        )}

        {/* Completed tasks are not listed here — the banner says when the day is done, and details are in the Task Schedule day panel. */}

        {/* Open now — window tasks whose window has opened but due date is future */}
        {filteredWindowInstances.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 px-1 flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-gray-400">Open now</span>
              <span className="text-[11px] text-gray-400">({filteredWindowInstances.length})</span>
            </div>
            <div className="space-y-3">
              {filteredWindowInstances.map((inst) => (
                <WindowTaskCard
                  key={inst.id}
                  inst={inst}
                  today={today}
                  role={role}
                  startingId={startingId}
                  isPending={isPending}
                  onStart={handleStart}
                  onMarkDone={(i) => setDoneModalInst(i)}
                  onSkip={(i) => setSkipModalInst(i)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Calendar */}
        <div className="mt-4 bg-white rounded-xl border border-gray-200 p-3 shadow-sm">
          <p className="text-xs font-bold uppercase tracking-wide text-gray-400 mb-3">Task Schedule</p>
          <TaskCalendar
            initialInstances={calendarInstances}
            initialWeekStart={calendarWeekStart}
            today={today}
            role={role}
            userId={userId}
            viewMode={viewMode}
            selectedOwnerId={viewMode !== "byOwner" ? "" : selectedOwnerId}
          />
        </div>

        {/* Admin skipped section */}
        {role === "ADMIN" && filteredSkipped.length > 0 && (
          <div className="mt-4">
            <button
              onClick={() => setExpandedSkipped((v) => !v)}
              className="w-full flex items-center justify-between px-4 py-2 bg-gray-100 text-gray-600 rounded-t-lg cursor-pointer hover:opacity-90"
            >
              <span className="text-sm font-semibold">Skipped ({filteredSkipped.length})</span>
              {expandedSkipped ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {expandedSkipped && (
              <div className="border border-t-0 border-gray-200 rounded-b-lg overflow-hidden bg-white">
                {filteredSkipped.map((inst) => (
                  <SkippedTaskRow
                    key={inst.id}
                    inst={inst}
                    actionId={actionId}
                    isPending={isPending}
                    onReopen={handleReopen}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

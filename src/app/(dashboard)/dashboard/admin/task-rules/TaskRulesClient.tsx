"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { TASK_FORM_REGISTRY, getFormKeyOptions, getFormLabel, isSystemManagedFormKey } from "@/lib/task-form-registry";
import { WINDOW_MODE_LABELS } from "@/lib/window-tasks";
import { MANUAL_FORM_KEY, MANUAL_TASK_LABEL, isManualTask } from "@/lib/manual-task";
import { buildRulePayload, ruleToFormState, showEndOfMonthOption, showEveryOption, recurrenceLabel, RECURRENCE_UNITS, type TaskRuleFormState } from "@/lib/task-rule-form";

interface Rule {
  id: string;
  title: string;
  description: string | null;
  facilityId: string;
  facilityName: string;
  ownerId: string;
  ownerName: string;
  triggerType: string;
  recurrenceUnit: string | null;
  recurrenceEvery: number | null;
  recurrenceStart: string;
  recurrenceEndOfMonth?: boolean | null;
  formKey: string | null;
  productName: string | null;
  isActive: boolean;
  windowMode: string;
  windowDaysBefore: number | null;
  isArchived: boolean;
  archivedAt: string | null;
  instanceCount: number;
  openInstanceCount: number;
  completedInstanceCount: number;
  auditCount: number;
  createdAt: string;
}

interface FacilityOption { id: string; name: string }
interface UserOption { id: string; name: string }
interface SyncStatus {
  facilityId: string;
  facilityName: string;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  activeCalendarRuleCount: number;
}

interface RefreshFacilityResult {
  facilityId: string;
  facilityName: string;
  error?: string;
  daysFound: number;
  productionDaysFound: number;
  created: number;
  deleted: number;
  flagged: number;
}

interface RefreshResult {
  results: RefreshFacilityResult[];
  totalCreated: number;
  totalDeleted: number;
  totalFlagged: number;
}

interface Props {
  rules: Rule[];
  facilities: FacilityOption[];
  users: UserOption[];
  syncStatuses: SyncStatus[];
}



function triggerLabel(rule: Rule): string {
  if (rule.triggerType === "ONE_OFF") return "One-off";
  if (rule.triggerType === "PRODUCTION_DAY") return "Production day";
  if (rule.triggerType === "PRODUCTION_ANY") return "Batch Sheet (every production)";
  if (rule.triggerType === "PRODUCTION_PRODUCT")
    return rule.productName ? `Product: ${rule.productName}` : "Production product";
  return recurrenceLabel(rule);
}

function formatPT(isoString: string | null): string {
  if (!isoString) return "never";
  return new Date(isoString).toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

// Format a date-only value as MM/DD/YYYY via string parts — never local-time conversion.
// Accepts both YYYY-MM-DD and full ISO strings like 2026-12-01T00:00:00.000Z.
function formatDateOnly(dateStr: string): string {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.slice(0, 10).split("-");
  return `${m}/${d}/${y}`;
}

// Normalize an API-returned date to YYYY-MM-DD for client state storage.
function normDateStr(dateStr: string): string {
  return dateStr ? dateStr.slice(0, 10) : dateStr;
}

function deleteMessage(rule: Rule): string {
  if (rule.instanceCount === 0) {
    return `"${rule.title}" has no generated tasks and will be permanently deleted.`;
  }
  const open = rule.openInstanceCount;
  if (open === 0) {
    return `"${rule.title}" has ${rule.instanceCount} task record${rule.instanceCount !== 1 ? "s" : ""}. It will be archived (no new tasks generated). History is kept.`;
  }
  return `"${rule.title}" has ${rule.instanceCount} task record${rule.instanceCount !== 1 ? "s" : ""}, ${open} still open. It will be archived and its ${open} open task${open !== 1 ? "s" : ""} skipped. History is kept.`;
}

const emptyForm: TaskRuleFormState = {
  title: "",
  description: "",
  facilityId: "",
  ownerId: "",
  triggerType: "RECURRING",
  recurrenceUnit: "day",
  recurrenceEvery: 1,
  recurrenceStart: new Date().toISOString().slice(0, 10),
  recurrenceEndOfMonth: false,
  formKey: MANUAL_FORM_KEY, // a new rule is a manual task unless a form is chosen
  productName: "",
  windowMode: "NONE",
  windowDaysBefore: 7,
};

export function TaskRulesClient({ rules: initialRules, facilities, users, syncStatuses }: Props) {
  const router = useRouter();
  const [rules, setRules] = useState(initialRules);
  const [showArchived, setShowArchived] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshResult, setRefreshResult] = useState<RefreshResult | null>(null);
  const [refreshDryRun, setRefreshDryRun] = useState(false);
  const [deleteModal, setDeleteModal] = useState<{ rule: Rule; message: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [permDeleteModal, setPermDeleteModal] = useState<Rule | null>(null);
  const [permDeleteConfirm, setPermDeleteConfirm] = useState("");
  const [permDeleting, setPermDeleting] = useState(false);
  const [permDeleteError, setPermDeleteError] = useState("");
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const staleSyncs = syncStatuses.filter((s) => {
    if (s.activeCalendarRuleCount === 0) return false;
    if (s.lastSyncError) return true;
    if (!s.lastSyncAt) return true;
    return Date.now() - new Date(s.lastSyncAt).getTime() > 24 * 60 * 60 * 1000;
  });

  const archivedCount = rules.filter((r) => r.isArchived).length;
  const visibleRules = showArchived ? rules : rules.filter((r) => !r.isArchived);

  function openCreate() {
    setEditingRule(null);
    setForm({ ...emptyForm, facilityId: facilities[0]?.id ?? "", ownerId: users[0]?.id ?? "" });
    setError("");
    setShowModal(true);
  }

  function openEdit(rule: Rule) {
    setEditingRule(rule);
    setForm(ruleToFormState(rule));
    setError("");
    setShowModal(true);
  }

  function openDeleteConfirm(rule: Rule) {
    setDeleteError("");
    setDeleteModal({ rule, message: deleteMessage(rule) });
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    try {
      const payload = buildRulePayload(form);

      setSaveMsg(null);
      if (editingRule) {
        const res = await fetch(`/api/task-rules/${editingRule.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) { const d = await res.json(); setError(d.error ?? "Save failed"); return; }
        const updated = await res.json();
        setRules((prev) =>
          prev.map((r) =>
            r.id === updated.id
              ? { ...r, ...updated, recurrenceStart: normDateStr(updated.recurrenceStart), facilityName: updated.facility.name, ownerName: updated.owner.name }
              : r
          )
        );
        if (updated.recurringResult != null) {
          const { created, deleted } = updated.recurringResult as { created: number; deleted: number };
          if (created > 0 || deleted > 0) {
            setSaveMsg(`Schedule updated: ${created} task${created !== 1 ? "s" : ""} created, ${deleted} untouched task${deleted !== 1 ? "s" : ""} removed.`);
          }
        }
        if (updated.generatorResult != null) {
          const { created } = updated.generatorResult;
          setSaveMsg(created > 0 ? `Created ${created} task${created !== 1 ? "s" : ""} from the calendar.` : "No matching productions in the next 7 days.");
        }
      } else {
        const res = await fetch("/api/task-rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) { const d = await res.json(); setError(d.error ?? "Save failed"); return; }
        const created = await res.json();
        setRules((prev) => [
          { ...created, recurrenceStart: normDateStr(created.recurrenceStart), facilityName: created.facility.name, ownerName: created.owner.name, instanceCount: 0, openInstanceCount: 0 },
          ...prev,
        ]);
        if (created.recurringResult != null && created.recurringResult.created > 0) {
          const n = created.recurringResult.created as number;
          setSaveMsg(`Created ${n} task${n !== 1 ? "s" : ""} for the next 30 days.`);
        }
        if (created.generatorResult != null) {
          const { created: n } = created.generatorResult;
          setSaveMsg(n > 0 ? `Created ${n} task${n !== 1 ? "s" : ""} from the calendar.` : "No matching productions in the next 7 days.");
        }
      }
      setShowModal(false);
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(rule: Rule) {
    try {
      const res = await fetch(`/api/task-rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !rule.isActive }),
      });
      if (!res.ok) return;
      const updated = await res.json();
      setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, isActive: updated.isActive } : r)));
      router.refresh();
    } catch {}
  }

  async function handleDelete() {
    if (!deleteModal) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/task-rules/${deleteModal.rule.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) { setDeleteError(data.error ?? "Delete failed"); return; }
      if (data.deleted) {
        setRules((prev) => prev.filter((r) => r.id !== deleteModal.rule.id));
      } else {
        setRules((prev) =>
          prev.map((r) =>
            r.id === deleteModal.rule.id
              ? { ...r, isActive: false, isArchived: true, openInstanceCount: 0 }
              : r
          )
        );
      }
      setDeleteModal(null);
      setShowModal(false);
      router.refresh();
    } catch {
      setDeleteError("Network error");
    } finally {
      setDeleting(false);
    }
  }

  async function handleRestore(rule: Rule) {
    try {
      const res = await fetch(`/api/task-rules/${rule.id}/restore`, { method: "POST" });
      if (!res.ok) return;
      setRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, isArchived: false, archivedAt: null, isActive: false } : r))
      );
      router.refresh();
    } catch {}
  }

  async function handlePermanentDelete() {
    if (!permDeleteModal) return;
    setPermDeleting(true);
    setPermDeleteError("");
    try {
      const res = await fetch(`/api/task-rules/${permDeleteModal.id}?permanent=true`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) { setPermDeleteError(data.error ?? "Delete failed"); return; }
      setRules((prev) => prev.filter((r) => r.id !== permDeleteModal.id));
      setPermDeleteModal(null);
      setPermDeleteConfirm("");
      router.refresh();
    } catch {
      setPermDeleteError("Network error");
    } finally {
      setPermDeleting(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshResult(null);
    try {
      const url = refreshDryRun ? "/api/task-rules/refresh?dryRun=true" : "/api/task-rules/refresh";
      const res = await fetch(url, { method: "POST" });
      const data = await res.json();
      setRefreshResult(data as RefreshResult);
      if (!refreshDryRun) router.refresh();
    } catch {
      setRefreshResult(null);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <>
      {staleSyncs.map((s) => (
        <div
          key={s.facilityId}
          className="mb-3 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 px-4 py-3 text-sm text-amber-800 dark:text-amber-200"
        >
          ⚠️ Calendar for <strong>{s.facilityName}</strong>{" "}
          {s.lastSyncError
            ? <>failed: {s.lastSyncError}. Last success: {formatPT(s.lastSyncAt)}</>
            : <>not refreshed since {formatPT(s.lastSyncAt)}</>}
        </div>
      ))}

      {saveMsg && (
        <div className="mb-3 rounded-lg border border-green-200 bg-green-50 dark:bg-green-900/20 dark:border-green-700 px-4 py-3 text-sm text-green-800 dark:text-green-200 flex items-center justify-between">
          <span>✓ {saveMsg}</span>
          <button onClick={() => setSaveMsg(null)} className="text-green-600 hover:text-green-800 dark:text-green-400 ml-4">✕</button>
        </div>
      )}

      <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={refreshDryRun}
              onChange={(e) => setRefreshDryRun(e.target.checked)}
              className="rounded"
            />
            Dry run
          </label>
          <button onClick={handleRefresh} disabled={refreshing} className="btn-secondary text-sm">
            {refreshing ? "Refreshing…" : "Refresh calendar now"}
          </button>
          {archivedCount > 0 && (
            <label className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="rounded"
              />
              Show archived ({archivedCount})
            </label>
          )}
        </div>
        <button onClick={openCreate} className="btn-primary">
          Create Rule
        </button>
      </div>

      {refreshResult && (
        <div className="mb-4 rounded-lg border border-gray-200 dark:border-gray-700 p-4 text-sm space-y-2">
          <div className="font-medium">
            Refresh result {refreshDryRun ? <span className="text-amber-600">(dry run — no changes written)</span> : ""}
          </div>
          {refreshResult.results.length === 0 ? (
            <p className="text-gray-500">No calendar-driven rules found.</p>
          ) : (
            refreshResult.results.map((r) => (
              <div key={r.facilityId}>
                <span className="font-medium">{r.facilityName}</span>
                {r.error ? (
                  <span className="ml-2 text-red-500">{r.error}</span>
                ) : (
                  <span className="ml-2 text-gray-600 dark:text-gray-300">
                    {r.daysFound} days in window ({r.productionDaysFound} with production) ·
                    created: {r.created} · deleted: {r.deleted} · flagged: {r.flagged}
                  </span>
                )}
              </div>
            ))
          )}
          <div className="text-gray-500 text-xs pt-1">
            Total — created: {refreshResult.totalCreated}, deleted: {refreshResult.totalDeleted}, flagged: {refreshResult.totalFlagged}
          </div>
        </div>
      )}

      {visibleRules.length === 0 ? (
        <div className="card p-8 text-center text-gray-500">
          {rules.length === 0
            ? "No task rules yet. Create one to get started."
            : "No active rules. Check \"Show archived\" to see archived rules."}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Title</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Facility</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Trigger</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Starts</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Owner</th>
                <th className="text-left px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Status</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600 dark:text-gray-300">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {visibleRules.map((rule) => (
                <tr
                  key={rule.id}
                  className={`hover:bg-gray-50 dark:hover:bg-gray-800/50 ${rule.isArchived ? "opacity-60" : ""}`}
                >
                  <td className="px-4 py-3">
                    <span className="font-medium">{rule.title}</span>
                    {rule.isArchived && (
                      <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
                        Archived
                      </span>
                    )}
                    {isManualTask(rule.formKey) ? (
                      <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5 font-normal">
                        {MANUAL_TASK_LABEL}
                      </div>
                    ) : (
                      <div className="text-xs text-gray-400 dark:text-gray-500 mt-0.5 font-normal">
                        {getFormLabel(rule.formKey) ?? `Unknown form (${rule.formKey})`}
                      </div>
                    )}
                    {rule.windowMode && rule.windowMode !== "NONE" && (
                      <div className="mt-0.5">
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                          {rule.windowMode === "PERIOD_START"
                            ? "Open: start of period"
                            : rule.windowMode === "DAYS_BEFORE"
                            ? `Open: ${rule.windowDaysBefore}d before`
                            : WINDOW_MODE_LABELS[rule.windowMode] ?? rule.windowMode}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{rule.facilityName}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{triggerLabel(rule)}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{formatDateOnly(rule.recurrenceStart)}</td>
                  <td className="px-4 py-3 text-gray-600 dark:text-gray-300">{rule.ownerName}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                        rule.isArchived
                          ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                          : rule.isActive
                          ? "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300"
                          : "bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400"
                      }`}
                    >
                      {rule.isArchived ? "Archived" : rule.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {rule.isArchived ? (
                      <>
                        <button onClick={() => handleRestore(rule)} className="btn-secondary text-xs px-3 py-1">
                          Restore
                        </button>
                        <button
                          onClick={() => { setPermDeleteConfirm(""); setPermDeleteError(""); setPermDeleteModal(rule); }}
                          className="text-xs px-3 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20 transition-colors"
                        >
                          Delete permanently
                        </button>
                      </>
                    ) : isSystemManagedFormKey(rule.formKey) ? (
                      // Created and maintained by the system (e.g. CAPA follow-up): nothing to edit, archive or delete here
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 text-gray-600" title="Its tasks are created and updated from the records they belong to">
                        System-managed
                      </span>
                    ) : (
                      <>
                        <button onClick={() => openEdit(rule)} className="btn-secondary text-xs px-3 py-1">
                          Edit
                        </button>
                        <button onClick={() => handleToggle(rule)} className="btn-secondary text-xs px-3 py-1">
                          {rule.isActive ? "Deactivate" : "Activate"}
                        </button>
                        {rule.formKey !== "sop_review" && (
                          <button
                            onClick={() => openDeleteConfirm(rule)}
                            className="text-xs px-3 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20 transition-colors"
                          >
                            Delete
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl w-full max-w-lg mx-4 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-semibold">
              {editingRule ? "Edit Task Rule" : "Create Task Rule"}
            </h2>

            {error && <p className="text-red-500 text-sm">{error}</p>}

            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium mb-1">Title *</label>
                <input
                  className="input w-full"
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Description</label>
                <textarea
                  className="input w-full"
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">Facility *</label>
                  <select
                    className="input w-full"
                    value={form.facilityId}
                    onChange={(e) => setForm((f) => ({ ...f, facilityId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {facilities.map((f) => (
                      <option key={f.id} value={f.id}>{f.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">Owner *</label>
                  <select
                    className="input w-full"
                    value={form.ownerId}
                    onChange={(e) => setForm((f) => ({ ...f, ownerId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Trigger Type</label>
                <select
                  className="input w-full"
                  value={form.triggerType}
                  onChange={(e) => setForm((f) => ({ ...f, triggerType: e.target.value }))}
                >
                  <option value="RECURRING">Recurring (calendar-independent)</option>
                  <option value="ONE_OFF">One-off</option>
                  <option value="PRODUCTION_DAY">Production day (any production scheduled)</option>
                  <option value="PRODUCTION_PRODUCT">Production product (specific product name)</option>
                  <option value="PRODUCTION_ANY">Batch Sheet (every production)</option>
                </select>
              </div>
              {form.triggerType === "PRODUCTION_PRODUCT" && (
                <div>
                  <label className="block text-sm font-medium mb-1">Product name to match *</label>
                  <input
                    className="input w-full"
                    placeholder="e.g. ProGranola — PB"
                    value={form.productName}
                    onChange={(e) => setForm((f) => ({ ...f, productName: e.target.value }))}
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    Case-insensitive substring match against the calendar product name.
                  </p>
                </div>
              )}
              {form.triggerType === "RECURRING" && (
                <div className="grid grid-cols-2 gap-3">
                  <div className={showEveryOption(form) ? "" : "hidden"}>
                    <label className="block text-sm font-medium mb-1">Every</label>
                    <input
                      type="number"
                      min={1}
                      className="input w-full"
                      value={form.recurrenceEvery}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, recurrenceEvery: parseInt(e.target.value) || 1 }))
                      }
                    />
                  </div>
                  <div className={showEveryOption(form) ? "" : "col-span-2"}>
                    <label className="block text-sm font-medium mb-1">Unit</label>
                    <select
                      className="input w-full"
                      value={form.recurrenceUnit}
                      onChange={(e) => setForm((f) => ({ ...f, recurrenceUnit: e.target.value }))}
                    >
                      {RECURRENCE_UNITS.map((u) => (
                        <option key={u.value} value={u.value}>{u.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
              {showEndOfMonthOption(form) && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.recurrenceEndOfMonth}
                    onChange={(e) => setForm((f) => ({ ...f, recurrenceEndOfMonth: e.target.checked }))}
                  />
                  <span>Due on the last day of the month</span>
                </label>
              )}
              <div>
                <label className="block text-sm font-medium mb-1">Start Date *</label>
                <input
                  type="date"
                  className="input w-full"
                  value={form.recurrenceStart}
                  onChange={(e) => setForm((f) => ({ ...f, recurrenceStart: e.target.value }))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Available from</label>
                <select
                  className="input w-full"
                  value={form.windowMode}
                  onChange={(e) => setForm((f) => ({ ...f, windowMode: e.target.value }))}
                >
                  <option value="NONE">Due date only</option>
                  <option value="PERIOD_START">Start of period (1st of month / Monday)</option>
                  <option value="DAYS_BEFORE">N days before due date</option>
                </select>
                {form.windowMode === "DAYS_BEFORE" && (
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={90}
                      className="input w-24"
                      value={form.windowDaysBefore}
                      onChange={(e) => setForm((f) => ({ ...f, windowDaysBefore: parseInt(e.target.value) || 1 }))}
                    />
                    <span className="text-sm text-gray-600">days before</span>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Linked Form</label>
                <select
                  className="input w-full"
                  value={isManualTask(form.formKey) ? MANUAL_FORM_KEY : form.formKey}
                  onChange={(e) => setForm((f) => ({ ...f, formKey: e.target.value }))}
                >
                  <option value={MANUAL_FORM_KEY}>{MANUAL_TASK_LABEL}</option>
                  {!isManualTask(form.formKey) && !TASK_FORM_REGISTRY[form.formKey] && (
                    <option value={form.formKey}>
                      Unknown form ({form.formKey}) — fix
                    </option>
                  )}
                  {getFormKeyOptions().filter((fk) => fk.value !== MANUAL_FORM_KEY).map((fk) => (
                    <option key={fk.value} value={fk.value}>{fk.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-between gap-3 pt-2">
              <div>
                {editingRule && editingRule.formKey !== "sop_review" && !editingRule.isArchived && (
                  <button
                    onClick={() => { setShowModal(false); openDeleteConfirm(editingRule); }}
                    className="text-sm px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20 transition-colors"
                  >
                    Delete rule…
                  </button>
                )}
              </div>
              <div className="flex gap-3">
                <button onClick={() => setShowModal(false)} className="btn-secondary">Cancel</button>
                <button onClick={handleSave} disabled={saving} className="btn-primary">
                  {saving ? "Saving…" : editingRule ? "Save Changes" : "Create Rule"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl w-full max-w-md mx-4 p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {deleteModal.rule.instanceCount === 0 ? "Delete rule?" : "Archive rule?"}
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">{deleteModal.message}</p>
            {deleteError && <p className="text-red-500 text-sm">{deleteError}</p>}
            <div className="flex justify-end gap-3 pt-2">
              <button onClick={() => setDeleteModal(null)} className="btn-secondary" disabled={deleting}>
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
              >
                {deleting ? "Processing…" : deleteModal.rule.instanceCount === 0 ? "Delete permanently" : "Archive rule"}
              </button>
            </div>
          </div>
        </div>
      )}

      {permDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-xl w-full max-w-md mx-4 p-6 space-y-4">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              Permanently delete rule?
            </h2>
            <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-3 text-sm text-red-700 dark:text-red-300 space-y-1">
              <p className="font-medium">This cannot be undone. The following will be erased:</p>
              <ul className="list-disc list-inside space-y-0.5 mt-1">
                <li>
                  {permDeleteModal.instanceCount} task record{permDeleteModal.instanceCount !== 1 ? "s" : ""}
                  {permDeleteModal.completedInstanceCount > 0 && (
                    <span className="text-red-500"> ({permDeleteModal.completedInstanceCount} completed)</span>
                  )}
                </li>
                <li>{permDeleteModal.auditCount} audit entr{permDeleteModal.auditCount !== 1 ? "ies" : "y"}</li>
              </ul>
              <p className="mt-1">Form submission records are not affected.</p>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1 text-gray-700 dark:text-gray-300">
                Type <span className="font-mono font-bold">{permDeleteModal.title}</span> to confirm
              </label>
              <input
                className="input w-full"
                value={permDeleteConfirm}
                onChange={(e) => setPermDeleteConfirm(e.target.value)}
                placeholder={permDeleteModal.title}
                autoFocus
              />
            </div>
            {permDeleteError && <p className="text-red-500 text-sm">{permDeleteError}</p>}
            <div className="flex justify-end gap-3 pt-2">
              <button
                onClick={() => { setPermDeleteModal(null); setPermDeleteConfirm(""); }}
                className="btn-secondary"
                disabled={permDeleting}
              >
                Cancel
              </button>
              <button
                onClick={handlePermanentDelete}
                disabled={permDeleting || permDeleteConfirm !== permDeleteModal.title}
                className="px-4 py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {permDeleting ? "Deleting…" : "Delete permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

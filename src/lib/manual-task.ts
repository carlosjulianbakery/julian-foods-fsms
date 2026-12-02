/**
 * Manual tasks: tasks whose rule has no linked form. A person finishes one with "Mark done" and a note.
 *
 * There is ONE such kind. It is stored as the form key "manual"; a rule saved before this was decided may
 * still have an empty form key, and that means exactly the same thing. Every screen and route asks
 * isManualTask() instead of comparing the form key itself.
 */

/** What a manual task's rule stores as its form key. */
export const MANUAL_FORM_KEY = "manual";
/** How the kind reads in the Task Rules "Linked Form" dropdown and list. */
export const MANUAL_TASK_LABEL = "Manual task (no form)";
/** The shortest completion note, and the shortest reason for reopening a completed manual task. */
export const MANUAL_NOTE_MIN = 10;
/** The statuses a task can be marked done from. */
export const OPEN_TASK_STATUSES: readonly string[] = ["UPCOMING", "DUE_TODAY", "OVERDUE", "IN_PROGRESS"];

/** True for a task (or rule) with no linked form: the form key is "manual", empty or missing. */
export function isManualTask(formKey: string | null | undefined): boolean {
  return formKey == null || String(formKey).trim() === "" || formKey === MANUAL_FORM_KEY;
}

/** The form key to store for a rule: the one given, or "manual" when none was chosen. */
export function normalizeFormKey(formKey: unknown): string {
  return typeof formKey === "string" && formKey.trim() !== "" ? formKey.trim() : MANUAL_FORM_KEY;
}

/** The status of an open task, from its due date alone (both dates are Pacific, YYYY-MM-DD). */
export function openStatusForDueDate(dueDate: string, today: string): "OVERDUE" | "DUE_TODAY" | "UPCOMING" {
  return dueDate < today ? "OVERDUE" : dueDate === today ? "DUE_TODAY" : "UPCOMING";
}

/** An admin may reopen a manual task that was marked done. (The route also refuses anything a form or the system completed.) */
export function canReopenDoneTask(role: string, task: { status: string; formKey: string | null | undefined }): boolean {
  return role === "ADMIN" && task.status === "DONE" && isManualTask(task.formKey);
}

type FetchLike = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
const defaultFetch: FetchLike = (url, init) => fetch(url, init);

/** Sends one task action. Resolves to null when it was saved, or to the message to show the person when it was not. */
async function postTaskAction(url: string, body: Record<string, unknown>, failure: string, fetchImpl: FetchLike): Promise<string | null> {
  try {
    const res = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
    const reason = typeof data?.error === "string" && data.error.trim() ? data.error.trim() : `the server answered ${res.status}`;
    return `${failure} (${reason}). Nothing was saved. Your text is still here: try again.`;
  } catch {
    return `${failure} (no connection). Nothing was saved. Your text is still here: try again.`;
  }
}

/** "Mark done" for a manual task. Null when done; otherwise the message to show, with the dialog left open. */
export function requestMarkDone(taskId: string, note: string, fetchImpl: FetchLike = defaultFetch): Promise<string | null> {
  return postTaskAction(`/api/task-instances/${taskId}/complete`, { note }, "The task could not be marked done", fetchImpl);
}

/** An admin reopens a manual task that was marked done. Null when reopened; otherwise the message to show. */
export function requestReopenDone(taskId: string, reason: string, fetchImpl: FetchLike = defaultFetch): Promise<string | null> {
  return postTaskAction(`/api/task-instances/${taskId}/reopen`, { reason }, "The task could not be reopened", fetchImpl);
}

/**
 * What a dialog's confirm button does: nothing when the text is too short; otherwise it submits, and if the
 * submit reports a problem it shows the message and unlocks the button again. It never clears the text and
 * never closes the dialog — closing is done by whoever owns the dialog, and only after a success.
 */
export async function submitDialog(
  text: string,
  submit: (text: string) => Promise<string | null | void> | string | null | void,
  ui: { setBusy: (busy: boolean) => void; setError: (message: string | null) => void },
  min = MANUAL_NOTE_MIN,
): Promise<boolean> {
  const trimmed = text.trim();
  if (trimmed.length < min) return false;
  ui.setBusy(true);
  ui.setError(null);
  const problem = await submit(trimmed);
  if (typeof problem === "string" && problem) {
    ui.setError(problem);
    ui.setBusy(false);
    return false;
  }
  return true;
}

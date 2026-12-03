/**
 * Skip task and Mark as missed, sent the way "Mark done" is (see src/lib/manual-task.ts): when the server
 * refuses, or cannot be reached, the dialog shows the reason, stays open with the text as typed, and its
 * button works again. Nothing here changes what the routes do.
 *
 * The confirm button itself is manual-task.ts's submitDialog, wrapped so that a second press while the first
 * request is still on its way sends nothing.
 */
import { MANUAL_NOTE_MIN, submitDialog } from "@/lib/manual-task";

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

/** "Skip task" (admin). Null when skipped; otherwise the message to show, with the dialog left open. */
export function requestSkipTask(taskId: string, reason: string, fetchImpl: FetchLike = defaultFetch): Promise<string | null> {
  return postTaskAction(`/api/task-instances/${taskId}/skip`, { reason }, "The task could not be skipped", fetchImpl);
}

/** "Mark as missed". Null when marked; otherwise the message to show, with the dialog left open. */
export function requestMarkMissed(taskId: string, reason: string, fetchImpl: FetchLike = defaultFetch): Promise<string | null> {
  return postTaskAction(`/api/task-instances/${taskId}/missed`, { reason }, "The task could not be marked as missed", fetchImpl);
}

/**
 * What a handler does with a request: when it reports a problem, hand the message back and do nothing else;
 * only when it was saved, run `onSaved` (close the dialog, refresh the page).
 */
export async function saveTaskAction(request: () => Promise<string | null>, onSaved: () => void): Promise<string | null> {
  const problem = await request();
  if (problem) return problem;
  onSaved();
  return null;
}

/**
 * The confirm button of a dialog, pressed. While one request is on its way a second press sends nothing.
 * Otherwise exactly submitDialog: too-short text sends nothing; a problem is shown and the button unlocked;
 * the text is never cleared and the dialog never closed from here.
 */
export async function submitDialogOnce(
  lock: { current: boolean },
  text: string,
  submit: (text: string) => Promise<string | null | void> | string | null | void,
  ui: { setBusy: (busy: boolean) => void; setError: (message: string | null) => void },
  min = MANUAL_NOTE_MIN,
): Promise<boolean> {
  if (lock.current) return false;
  lock.current = true;
  try {
    return await submitDialog(text, submit, ui, min);
  } finally {
    lock.current = false;
  }
}

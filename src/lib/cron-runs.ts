/**
 * The run log of the scheduled jobs, and the rule that replaces "only in Pacific hour 0":
 * a job does its work if it has not yet run for the current Pacific date.
 *
 * Vercel schedules are UTC and, on this plan, fire up to an hour late. Each nightly job therefore has two
 * entries (07:xx and 08:xx UTC). Whichever fires first after Pacific midnight claims the date by writing a
 * 'running' row; the database allows only one running-or-ok row per job and Pacific date, so a later
 * firing of the same date finds the claim and is recorded as 'skipped'. A firing before midnight belongs
 * to the date that already ran, so the work still happens at the start of the Pacific day, in winter and
 * in summer, whatever the delay.
 *
 * Every firing leaves a row (ok, failed or skipped), even with nothing to do: that is the proof a job ran.
 * The log never stops the work: if it cannot be written, the job runs anyway and the error is logged.
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getPacificToday } from "@/lib/pacific-time";

export type CronJob = "task-generator" | "sop-review-reminders" | "check-stock-levels" | "shipstation-sync" | "monthly-cleaning-624-auto-submit";
/** The jobs that claim their Pacific date (one run per date). The monthly auto-submit only leaves a heartbeat. */
export const CLAIMING_JOBS: CronJob[] = ["task-generator", "sop-review-reminders", "check-stock-levels", "shipstation-sync"];

/** The longest any cron route may run (its `maxDuration`), in seconds. */
export const CRON_MAX_DURATION_SECONDS = 300;
/**
 * A function that times out or dies cannot release its own claim. A 'running' row older than this is
 * treated as failed and the next firing takes over. Three times the longest a route may run (15 minutes),
 * and well under the hour between a job's two entries.
 */
export const STALE_CLAIM_MS = 3 * CRON_MAX_DURATION_SECONDS * 1000;
export const STALE_CLAIM_ERROR = "did not finish: its claim was older than 15 minutes, so it is treated as failed";
/** A summary larger than this is not stored whole. */
const SUMMARY_MAX_CHARS = 20_000;

const dayOf = (pacificDate: string) => new Date(`${pacificDate}T00:00:00Z`);
const slotOf = (req: Request) => new URL(req.url).searchParams.get("slot")?.slice(0, 40) || null;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The database refusing a second running-or-ok row for the same job and Pacific date. */
const isClaimTaken = (e: unknown) => (e as { code?: string } | null)?.code === "P2002" || /cron_runs_claim_key|Unique constraint|23505/i.test(message(e));

async function summaryOf(res: NextResponse): Promise<unknown> {
  try {
    const body = await res.clone().json();
    return JSON.stringify(body).length > SUMMARY_MAX_CHARS ? { truncated: true, status: res.status } : body;
  } catch { return { status: res.status }; }
}
/** 2xx is a run that did its work; 207 (some part failed) and anything else is a failed run. */
const succeeded = (res: NextResponse) => res.status >= 200 && res.status < 300 && res.status !== 207;

type Claim = { claimed: true; id: string } | { claimed: false; reason: string };

/** Tries to claim (job, Pacific date). Throws only when the log itself cannot be read or written. */
async function claim(job: CronJob, pacificDate: string, slot: string | null, now: Date): Promise<Claim> {
  const day = dayOf(pacificDate);
  // A run that never finished: its claim is released, with the reason, before this firing tries to claim
  await prisma.cronRun.updateMany({
    where: { job, pacificDate: day, outcome: "running", startedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
    data: { outcome: "failed", finishedAt: now, error: STALE_CLAIM_ERROR },
  });
  try {
    const row = await prisma.cronRun.create({ data: { job, pacificDate: day, slot, outcome: "running", startedAt: now } });
    return { claimed: true, id: row.id };
  } catch (e) {
    if (!isClaimTaken(e)) throw e;
  }
  const holder = await prisma.cronRun.findFirst({ where: { job, pacificDate: day, outcome: { in: ["running", "ok"] } } });
  const reason = holder?.outcome === "running" ? `another run for ${pacificDate} is in progress` : `already ran for ${pacificDate}`;
  // The heartbeat of this firing. If it cannot be written the firing is still skipped: the date is claimed.
  try {
    await prisma.cronRun.create({ data: { job, pacificDate: day, slot, outcome: "skipped", reason, startedAt: now, finishedAt: now } });
  } catch (e) {
    console.error(`[cron-runs] ${job}: could not record the skipped firing:`, message(e));
  }
  return { claimed: false, reason };
}

async function finish(id: string | null, outcome: "ok" | "failed", summary: unknown, error: string | null) {
  if (!id) return;
  try {
    await prisma.cronRun.update({ where: { id }, data: { outcome, finishedAt: new Date(), summary: (summary ?? undefined) as never, error } });
  } catch (e) {
    console.error(`[cron-runs] could not record the end of run ${id}:`, message(e));
  }
}

/**
 * Runs `work` if this job has not yet run for the current Pacific date (taken now, at the moment of
 * firing), and records the firing either way. `work` is the route's own handler, unchanged.
 */
export async function oncePerPacificDate(req: Request, job: CronJob, work: () => Promise<NextResponse>): Promise<NextResponse> {
  const pacificDate = getPacificToday();
  let runId: string | null = null;
  try {
    const c = await claim(job, pacificDate, slotOf(req), new Date());
    if (!c.claimed) return NextResponse.json({ skipped: true, reason: c.reason, pacificDate });
    runId = c.id;
  } catch (e) {
    // The log must never stop the work. Every job is safe to run twice.
    console.error(`[cron-runs] ${job}: the run log could not be written, running anyway:`, message(e));
  }
  let res: NextResponse;
  try {
    res = await work();
  } catch (e) {
    await finish(runId, "failed", null, message(e).slice(0, 2000));
    throw e;
  }
  const ok = succeeded(res);
  await finish(runId, ok ? "ok" : "failed", await summaryOf(res), ok ? null : `HTTP ${res.status}`);
  return res;
}

/**
 * For a job that keeps its own rules about when to act (the 624 monthly auto-submit): runs `work` exactly
 * as before, with no claim, and records that it ran. Nothing about the job's logic changes.
 */
export async function withHeartbeat(req: Request, job: CronJob, work: () => Promise<NextResponse>): Promise<NextResponse> {
  const pacificDate = getPacificToday();
  const startedAt = new Date();
  const record = async (outcome: "ok" | "failed", summary: unknown, error: string | null) => {
    const data = { job, pacificDate: dayOf(pacificDate), slot: slotOf(req), startedAt, finishedAt: new Date(), summary: (summary ?? undefined) as never, error };
    try {
      await prisma.cronRun.create({ data: { ...data, outcome } });
    } catch (e) {
      if (!isClaimTaken(e)) { console.error(`[cron-runs] ${job}: could not record the heartbeat:`, message(e)); return; }
      // A second run on a date that already has an 'ok' heartbeat (a manual call): the work was done again, and it is still recorded
      try { await prisma.cronRun.create({ data: { ...data, outcome: "skipped", reason: `ran again on ${pacificDate}: this date already has an ok heartbeat (this job has no claim)` } }); }
      catch (e2) { console.error(`[cron-runs] ${job}: could not record the heartbeat:`, message(e2)); }
    }
  };
  let res: NextResponse;
  try {
    res = await work();
  } catch (e) {
    await record("failed", null, message(e).slice(0, 2000));
    throw e;
  }
  const ok = succeeded(res);
  await record(ok ? "ok" : "failed", await summaryOf(res), ok ? null : `HTTP ${res.status}`);
  return res;
}

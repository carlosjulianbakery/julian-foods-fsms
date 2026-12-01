/**
 * For tests only: a stand-in for the `cron_runs` table that keeps the one rule the database enforces —
 * at most one 'running' or 'ok' row per job and Pacific date (the partial unique index) — and can be told
 * to fail, to prove the log never stops a job.
 */
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const cronLog = { rows: [] as Row[], seq: 0, failAll: false, failCreate: false, failUpdate: false };
export function resetCronLog() { cronLog.rows = []; cronLog.seq = 0; cronLog.failAll = false; cronLog.failCreate = false; cronLog.failUpdate = false; }
const HOLDS = ["running", "ok"];
const sameDay = (a: Date, b: Date) => a.getTime() === b.getTime();
const down = () => new Error("the database is not reachable (test)");

function matches(r: Row, where: Row): boolean {
  return Object.entries(where).every(([k, cond]) => {
    const v = r[k];
    if (cond instanceof Date) return v instanceof Date && sameDay(v, cond);
    if (cond && typeof cond === "object") {
      if ("in" in cond) return (cond.in as unknown[]).includes(v);
      if ("lt" in cond) return v.getTime() < (cond.lt as Date).getTime();
    }
    return v === cond;
  });
}

export const cronRunModel = {
  create: async ({ data }: { data: Row }) => {
    if (cronLog.failAll || cronLog.failCreate) throw down();
    if (HOLDS.includes(data.outcome) && cronLog.rows.some((r) => r.job === data.job && sameDay(r.pacificDate, data.pacificDate) && HOLDS.includes(r.outcome))) {
      throw Object.assign(new Error('Unique constraint failed on the fields: (`job`,`pacificDate`) — index cron_runs_claim_key'), { code: "P2002" });
    }
    const row = { id: `run-${++cronLog.seq}`, slot: null, reason: null, finishedAt: null, summary: null, error: null, startedAt: new Date(), ...data };
    cronLog.rows.push(row);
    return { ...row };
  },
  updateMany: async ({ where, data }: { where: Row; data: Row }) => {
    if (cronLog.failAll) throw down();
    const hit = cronLog.rows.filter((r) => matches(r, where));
    for (const r of hit) Object.assign(r, data);
    return { count: hit.length };
  },
  findFirst: async ({ where }: { where: Row }) => {
    if (cronLog.failAll) throw down();
    const r = cronLog.rows.find((x) => matches(x, where));
    return r ? { ...r } : null;
  },
  update: async ({ where, data }: { where: { id: string }; data: Row }) => {
    if (cronLog.failAll || cronLog.failUpdate) throw down();
    const r = cronLog.rows.find((x) => x.id === where.id);
    if (!r) throw new Error("row not found");
    Object.assign(r, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)));
    return { ...r };
  },
};
/** The rows of one job, as "pacificDate outcome slot". */
export const logOf = (job: string) => cronLog.rows.filter((r) => r.job === job).map((r) => `${r.pacificDate.toISOString().slice(0, 10)} ${r.outcome} ${r.slot ?? "-"}`);

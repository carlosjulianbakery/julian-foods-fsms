/**
 * Database setup for the run log of the scheduled jobs, kept here so the exact statements that were
 * applied are in the repository and can be checked by a test. Every statement is idempotent and only
 * ADDS: one new table and two indexes. No existing table is changed.
 *
 * The partial unique index is the rule itself: for one job and one Pacific date there can be at most one
 * row that is running or finished ok. Rows of skipped firings and of failed runs are not limited.
 */
export const CRON_RUNS_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS cron_runs (
  id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  job           TEXT NOT NULL,
  "pacificDate" DATE NOT NULL,
  slot          TEXT,
  outcome       TEXT NOT NULL,
  reason        TEXT,
  "startedAt"   TIMESTAMPTZ NOT NULL DEFAULT now(),
  "finishedAt"  TIMESTAMPTZ,
  summary       JSONB,
  error         TEXT
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS cron_runs_claim_key ON cron_runs (job, "pacificDate") WHERE outcome IN ('running','ok')`,
  `CREATE INDEX IF NOT EXISTS cron_runs_job_idx ON cron_runs (job, "startedAt")`,
];

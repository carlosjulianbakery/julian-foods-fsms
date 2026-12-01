/**
 * Database setup for Maintenance Work Orders, kept here so the exact statements that were applied are in
 * the repository and can be checked by a test. Every statement is idempotent and only ADDS: four new
 * tables, their indexes and foreign keys. No existing table is changed.
 */
export const WORK_ORDER_TABLES_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS work_order_equipment_lists (
  facility      TEXT PRIMARY KEY,
  version       INTEGER NOT NULL DEFAULT 1,
  "updatedById" TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT work_order_equipment_lists_updated_fkey FOREIGN KEY ("updatedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE TABLE IF NOT EXISTS work_order_equipment (
  id            TEXT PRIMARY KEY,
  facility      TEXT NOT NULL,
  name          TEXT NOT NULL,
  "sortOrder"   INTEGER NOT NULL DEFAULT 0,
  "retiredAt"   TIMESTAMP(3),
  "retiredById" TEXT,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT work_order_equipment_retired_fkey FOREIGN KEY ("retiredById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_order_equipment_created_fkey FOREIGN KEY ("createdById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_order_equipment_updated_fkey FOREIGN KEY ("updatedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE INDEX IF NOT EXISTS work_order_equipment_facility_idx ON work_order_equipment (facility, "sortOrder")`,
  `CREATE TABLE IF NOT EXISTS work_orders (
  id                 TEXT PRIMARY KEY,
  reference          TEXT NOT NULL,
  facility           TEXT NOT NULL,
  "requestType"      TEXT NOT NULL,
  "equipmentId"      TEXT,
  "equipmentName"    TEXT NOT NULL,
  problem            TEXT NOT NULL DEFAULT '',
  priority           TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'open',
  "dueDate"          DATE NOT NULL,
  "requestedById"    TEXT,
  "requestedByName"  TEXT NOT NULL DEFAULT '',
  "requestedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "assigneeId"       TEXT,
  "assigneeName"     TEXT NOT NULL DEFAULT '',
  "startedAt"        TIMESTAMP(3),
  "startDate"        DATE,
  "startTime"        TEXT,
  "stopTime"         TEXT,
  "repairedByKind"   TEXT,
  "repairedByUserId" TEXT,
  "repairedByName"   TEXT NOT NULL DEFAULT '',
  "toolsAccounted"   BOOLEAN,
  "workDescription"  TEXT NOT NULL DEFAULT '',
  "completedDate"    DATE,
  "signatureName"    TEXT NOT NULL DEFAULT '',
  "signedById"       TEXT,
  "signedAt"         TIMESTAMP(3),
  "cancelledAt"      TIMESTAMP(3),
  "cancelledById"    TEXT,
  "cancelReason"     TEXT,
  "taskInstanceId"   TEXT,
  "updatedById"      TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT work_orders_equipment_fkey FOREIGN KEY ("equipmentId")      REFERENCES work_order_equipment(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_orders_requested_fkey FOREIGN KEY ("requestedById")    REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_orders_assignee_fkey  FOREIGN KEY ("assigneeId")       REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_orders_repaired_fkey  FOREIGN KEY ("repairedByUserId") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_orders_signed_fkey    FOREIGN KEY ("signedById")       REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_orders_cancelled_fkey FOREIGN KEY ("cancelledById")    REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT work_orders_updated_fkey   FOREIGN KEY ("updatedById")      REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS work_orders_reference_key ON work_orders (reference)`,
  `CREATE INDEX IF NOT EXISTS work_orders_status_idx ON work_orders (status, "dueDate")`,
  `CREATE INDEX IF NOT EXISTS work_orders_requested_idx ON work_orders ("requestedById")`,
  `CREATE INDEX IF NOT EXISTS work_orders_assignee_idx ON work_orders ("assigneeId")`,
  `CREATE INDEX IF NOT EXISTS work_orders_equipment_idx ON work_orders (facility, "equipmentName")`,
  `CREATE TABLE IF NOT EXISTS work_order_events (
  id            TEXT PRIMARY KEY,
  "workOrderId" TEXT NOT NULL,
  reference     TEXT NOT NULL DEFAULT '',
  action        TEXT NOT NULL,
  "userId"      TEXT,
  "userName"    TEXT NOT NULL DEFAULT '',
  changes       JSONB NOT NULL DEFAULT '[]',
  note          TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT work_order_events_order_fkey FOREIGN KEY ("workOrderId") REFERENCES work_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT work_order_events_user_fkey  FOREIGN KEY ("userId")      REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE INDEX IF NOT EXISTS work_order_events_order_idx ON work_order_events ("workOrderId", "createdAt")`,
];

/**
 * Phase 2: one new table for attachments, and three new values on the existing "NotificationType" enum
 * (the only change to something that already exists; it adds, and takes nothing away).
 * Postgres 12 and later accept ADD VALUE inside a transaction; the new values are simply not usable
 * until that transaction has committed, and nothing here uses them.
 */
export const WORK_ORDER_PHASE2_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS work_order_attachments (
  id               TEXT PRIMARY KEY,
  "workOrderId"    TEXT NOT NULL,
  kind             TEXT NOT NULL,
  "fileName"       TEXT NOT NULL,
  "fileUrl"        TEXT NOT NULL,
  pathname         TEXT NOT NULL,
  "fileSize"       INTEGER,
  "mimeType"       TEXT,
  description      TEXT NOT NULL DEFAULT '',
  "uploadedById"   TEXT,
  "uploadedByName" TEXT NOT NULL DEFAULT '',
  "uploadedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT work_order_attachments_order_fkey    FOREIGN KEY ("workOrderId")  REFERENCES work_orders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT work_order_attachments_uploaded_fkey FOREIGN KEY ("uploadedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE INDEX IF NOT EXISTS work_order_attachments_order_idx ON work_order_attachments ("workOrderId", kind)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS work_order_attachments_url_key ON work_order_attachments ("fileUrl")`,
  `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_ASSIGNED'`,
  `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_COMPLETED'`,
  `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_CANCELLED'`,
];

/**
 * Editing a request after it was opened: one additive column on work_orders — the request's own version,
 * so an edit of the request and a Step 2 save never make each other stale — and one new value on the
 * existing "NotificationType" enum. Nothing is taken away. Postgres 12 and later accept ADD VALUE inside a
 * transaction; the new value is simply not usable until that transaction has committed.
 */
export const WORK_ORDER_REQUEST_EDIT_SQL: string[] = [
  `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS "requestUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP`,
  `ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WORK_ORDER_UPDATED'`,
];

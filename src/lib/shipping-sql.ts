/**
 * Database setup for the Shipping Form, kept here so the exact statements that were applied are in the
 * repository and can be checked by a test. Every statement is idempotent and only ADDS: three new tables,
 * their indexes and foreign keys. No existing table is changed. (The table for photos comes with Phase 2.)
 *
 * shipping_records.reference is NULL while a shipment is a draft and is given at submit; the unique index
 * allows any number of NULLs, so many drafts can exist together.
 */
export const SHIPPING_TABLES_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS shipping_carriers (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  "sortOrder"   INTEGER NOT NULL DEFAULT 0,
  "retiredAt"   TIMESTAMP(3),
  "retiredById" TEXT,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT shipping_carriers_retired_fkey FOREIGN KEY ("retiredById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_carriers_created_fkey FOREIGN KEY ("createdById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_carriers_updated_fkey FOREIGN KEY ("updatedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE INDEX IF NOT EXISTS shipping_carriers_sort_idx ON shipping_carriers ("sortOrder")`,
  `CREATE TABLE IF NOT EXISTS shipping_records (
  id                         TEXT PRIMARY KEY,
  reference                  TEXT,
  status                     TEXT NOT NULL DEFAULT 'draft',
  "dateShipped"              DATE,
  "carrierId"                TEXT,
  "carrierName"              TEXT NOT NULL DEFAULT '',
  "customerName"             TEXT NOT NULL DEFAULT '',
  "invoiceNumber"            TEXT NOT NULL DEFAULT '',
  "customerPo"               TEXT NOT NULL DEFAULT '',
  "employeeName"             TEXT NOT NULL DEFAULT '',
  notes                      TEXT NOT NULL DEFAULT '',
  "vehicleClean"             BOOLEAN NOT NULL DEFAULT false,
  "vehicleOdorFree"          BOOLEAN NOT NULL DEFAULT false,
  "vehicleInsectFree"        BOOLEAN NOT NULL DEFAULT false,
  "vehicleContaminationFree" BOOLEAN NOT NULL DEFAULT false,
  "transportType"            TEXT,
  "temperatureF"             DOUBLE PRECISION,
  "temperatureUnit"          TEXT NOT NULL DEFAULT 'F',
  "temperatureLimitF"        DOUBLE PRECISION,
  "temperatureOutOfRange"    BOOLEAN NOT NULL DEFAULT false,
  "docInvoice"               BOOLEAN NOT NULL DEFAULT false,
  "docCoa"                   BOOLEAN NOT NULL DEFAULT false,
  "docBol"                   BOOLEAN NOT NULL DEFAULT false,
  "docShippingVerification"  BOOLEAN NOT NULL DEFAULT false,
  "docReleased"              BOOLEAN NOT NULL DEFAULT false,
  "docQuantitiesMatch"       BOOLEAN NOT NULL DEFAULT false,
  "poStatus"                 TEXT,
  "uncheckedCount"           INTEGER NOT NULL DEFAULT 0,
  explanation                TEXT NOT NULL DEFAULT '',
  "needsAttention"           BOOLEAN NOT NULL DEFAULT false,
  "createdById"              TEXT,
  "createdByName"            TEXT NOT NULL DEFAULT '',
  "submittedById"            TEXT,
  "submittedByName"          TEXT NOT NULL DEFAULT '',
  "submittedAt"              TIMESTAMP(3),
  "correctedAt"              TIMESTAMP(3),
  "correctedById"            TEXT,
  "voidedAt"                 TIMESTAMP(3),
  "voidedById"               TEXT,
  "voidReason"               TEXT,
  "updatedById"              TEXT,
  "createdAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT shipping_records_carrier_fkey   FOREIGN KEY ("carrierId")     REFERENCES shipping_carriers(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_records_created_fkey   FOREIGN KEY ("createdById")   REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_records_submitted_fkey FOREIGN KEY ("submittedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_records_corrected_fkey FOREIGN KEY ("correctedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_records_voided_fkey    FOREIGN KEY ("voidedById")    REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT shipping_records_updated_fkey   FOREIGN KEY ("updatedById")   REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS shipping_records_reference_key ON shipping_records (reference)`,
  `CREATE INDEX IF NOT EXISTS shipping_records_status_idx ON shipping_records (status, "dateShipped")`,
  `CREATE INDEX IF NOT EXISTS shipping_records_invoice_idx ON shipping_records ("invoiceNumber")`,
  `CREATE INDEX IF NOT EXISTS shipping_records_created_idx ON shipping_records ("createdById", status)`,
  `CREATE TABLE IF NOT EXISTS shipping_events (
  id          TEXT PRIMARY KEY,
  "recordId"  TEXT NOT NULL,
  reference   TEXT NOT NULL DEFAULT '',
  action      TEXT NOT NULL,
  "userId"    TEXT,
  "userName"  TEXT NOT NULL DEFAULT '',
  changes     JSONB NOT NULL DEFAULT '[]',
  note        TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT shipping_events_record_fkey FOREIGN KEY ("recordId") REFERENCES shipping_records(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT shipping_events_user_fkey   FOREIGN KEY ("userId")   REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE INDEX IF NOT EXISTS shipping_events_record_idx ON shipping_events ("recordId", "createdAt")`,
];

/**
 * Phase 2: one new table for the photos and PDFs of a shipment. It only adds. Files themselves live in
 * the private Blob store, under shipping/<record id>/; a row holds where, and who added it.
 */
export const SHIPPING_PHASE2_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS shipping_attachments (
  id               TEXT PRIMARY KEY,
  "recordId"       TEXT NOT NULL,
  "fileName"       TEXT NOT NULL,
  "fileUrl"        TEXT NOT NULL,
  pathname         TEXT NOT NULL,
  "fileSize"       INTEGER,
  "mimeType"       TEXT,
  description      TEXT NOT NULL DEFAULT '',
  "uploadedById"   TEXT,
  "uploadedByName" TEXT NOT NULL DEFAULT '',
  "uploadedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT shipping_attachments_record_fkey   FOREIGN KEY ("recordId")     REFERENCES shipping_records(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT shipping_attachments_uploaded_fkey FOREIGN KEY ("uploadedById") REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
)`,
  `CREATE INDEX IF NOT EXISTS shipping_attachments_record_idx ON shipping_attachments ("recordId", "uploadedAt")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS shipping_attachments_url_key ON shipping_attachments ("fileUrl")`,
];

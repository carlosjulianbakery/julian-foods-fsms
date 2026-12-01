/** Shipping Form: the pure rules (no database), the SQL as applied, and what the form must NOT be part of. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import {
  CHECK_FIELDS, DOCUMENT_CHECKS, FROZEN_MAX_F, PO_STATUSES, REFRIGERATED_MAX_F, SHIP_REFERENCE_KIND, TEMPERATURE_HINTS, TRANSPORT_TYPES, VEHICLE_CHECKS, addDays, customerSuggestions, defaultFrom, derive,
  describeShipChange, draftAge, fieldsPayload, flagsOf, formValues, matchKey, matchesShipFilters, parseShipFields, parseShipFilters, parseTemperature, shipFiltersQuery, shippingCan, submitProblems, temperatureLimitFor,
} from "@/lib/shipping";
import { SHIPPING_TABLES_SQL } from "@/lib/shipping-sql";
import { REFERENCE_KIND, formatReference } from "@/lib/quality";
import { TASK_FORM_REGISTRY } from "@/lib/task-form-registry";
import { PROGRESS_PROVIDERS } from "@/lib/task-progress";

const TICKED = Object.fromEntries(CHECK_FIELDS.map((f) => [f, true]));
const FULL = { dateShipped: "2026-12-01", carrierName: "FedEx Freight", customerName: "Acme Foods", invoiceNumber: "INV-1", employeeName: "Hugo Ayala", ...TICKED, transportType: "room_temperature", temperatureF: null, poStatus: "full", notes: "", explanation: "" };
const TODAY = "2026-12-01";

describe("the form's wording is the paper form's", () => {
  it("four vehicle boxes, six documentation boxes, three transport types, two PO statuses", () => {
    expect(VEHICLE_CHECKS.map((c) => c.label)).toEqual(["Vehicle is Clean", "Free of Odor", "Free of Insects", "Free of Contamination Risk"]);
    expect(DOCUMENT_CHECKS.map((c) => c.label)).toEqual([
      "Invoice", "COA Included / Extension Letter", "BOL / Packing Slip", "Shipping Verification",
      "Product approved for release by Production Manager (if product is stored in 3021, proceed to mark as Released)", "Product and quantities match Invoice",
    ]);
    expect(CHECK_FIELDS).toHaveLength(10);
    expect(Object.values(TRANSPORT_TYPES)).toEqual(["Refrigerated", "Frozen", "Room Temperature"]);
    expect(Object.values(PO_STATUSES)).toEqual(["Full PO Shipped", "Partial PO Shipped (add detail in Notes)"]);
  });
  it("the reference kind is SHIP, kept here and not in the Quality file", () => {
    expect(SHIP_REFERENCE_KIND).toBe("SHIP");
    expect(formatReference(SHIP_REFERENCE_KIND, 2026, 1)).toBe("SHIP-2026-001");
    expect(formatReference(SHIP_REFERENCE_KIND, 2026, 1234)).toBe("SHIP-2026-1234");
    expect(Object.values(REFERENCE_KIND)).toEqual(["CI", "CAPA", "WO"]);
  });
});

describe("temperature", () => {
  it("the limits are named constants and the form shows them", () => {
    expect([REFRIGERATED_MAX_F, FROZEN_MAX_F]).toEqual([41, 0]);
    expect([temperatureLimitFor("refrigerated"), temperatureLimitFor("frozen"), temperatureLimitFor("room_temperature"), temperatureLimitFor(null)]).toEqual([41, 0, null, null]);
    expect(TEMPERATURE_HINTS.refrigerated).toContain("41°F");
    expect(TEMPERATURE_HINTS.refrigerated).toContain("FDA Food Code cold holding");
    expect(TEMPERATURE_HINTS.frozen).toContain("0°F");
  });
  it.each([["41", 41], ["41.0", 41], [" 38.5 ", 38.5], ["-2", -2], ["+3", 3], [41, 41], [0, 0], ["-0", 0], ["100", 100], [-10.5, -10.5]])("%j is read as %s", (typed, value) => {
    expect(parseTemperature(typed)).toEqual({ value, problem: null });
  });
  it.each(["", null, undefined, "   "])("%j is no reading", (typed) => expect(parseTemperature(typed)).toEqual({ value: null, problem: null }));
  it.each(["cold", "41,5", "38.55", "4 1", "1e2", "--2", "41F", "1234", true, {}, NaN, Infinity])("%j is refused in plain words", (typed) => {
    expect(parseTemperature(typed)).toEqual({ value: null, problem: "Temperature: enter a number in °F with one decimal at most, for example 38 or 38.5." });
  });
  it.each([
    ["refrigerated", "41", false], ["refrigerated", "41.0", false], ["refrigerated", "41.1", true], ["refrigerated", "-2", false],
    ["frozen", "0", false], ["frozen", "0.1", true], ["frozen", "-2", false], ["room_temperature", "90", false],
  ])("%s at %s: out of range = %s", (transportType, temperatureF, out) => {
    expect(derive({ ...FULL, transportType, temperatureF }).temperatureOutOfRange).toBe(out);
  });
  it("Room Temperature keeps no reading, whatever was typed", () => {
    expect(derive({ ...FULL, transportType: "room_temperature", temperatureF: "70" })).toMatchObject({ temperatureF: null, temperatureLimitF: null, temperatureOutOfRange: false });
  });
});

describe("what follows from the boxes, the PO status and the temperature", () => {
  it("everything ticked, full PO, in range: nothing needs attention and no explanation is asked for", () => {
    expect(derive(FULL)).toMatchObject({ uncheckedCount: 0, needsAttention: false, explanationRequired: false });
  });
  it("needs attention = a box not ticked, a partial PO, or the temperature out of range", () => {
    expect(derive({ ...FULL, docCoa: false, vehicleClean: false })).toMatchObject({ uncheckedCount: 2, needsAttention: true, explanationRequired: true });
    expect(derive({ ...FULL, poStatus: "partial" })).toMatchObject({ uncheckedCount: 0, needsAttention: true, explanationRequired: false });
    expect(derive({ ...FULL, transportType: "frozen", temperatureF: 3 })).toMatchObject({ temperatureOutOfRange: true, needsAttention: true, explanationRequired: true });
    expect(derive({})).toMatchObject({ uncheckedCount: 10, needsAttention: true });
  });
  it("the flags of a row", () => {
    expect(flagsOf({ uncheckedCount: 0, poStatus: "full", temperatureOutOfRange: false })).toEqual([]);
    expect(flagsOf({ uncheckedCount: 2, poStatus: "partial", temperatureOutOfRange: true }).map((f) => f.key)).toEqual(["unchecked", "partial", "temperature"]);
  });
});

describe("what a submit needs (the same function runs in the browser and on the server)", () => {
  const fields = (v: Record<string, unknown>) => submitProblems(v, TODAY).map((p) => p.field);
  it("a complete shipment has nothing missing", () => expect(submitProblems(FULL, TODAY)).toEqual([]));
  it("an empty one lists everything that is required, and the explanation for its ten empty boxes", () => {
    expect(fields({})).toEqual(["dateShipped", "carrierName", "customerName", "invoiceNumber", "employeeName", "transportType", "poStatus", "explanation"]);
  });
  it("the date: required, valid, not in the future", () => {
    expect(fields({ ...FULL, dateShipped: "2026-12-02" })).toEqual(["dateShipped"]);
    expect(fields({ ...FULL, dateShipped: "2026-02-30" })).toEqual(["dateShipped"]);
    expect(fields({ ...FULL, dateShipped: "2026-11-30" })).toEqual([]);
  });
  it("the temperature: required for Refrigerated and Frozen, and a number", () => {
    expect(fields({ ...FULL, transportType: "refrigerated" })).toEqual(["temperatureF"]);
    expect(fields({ ...FULL, transportType: "frozen", temperatureF: "cold" })).toEqual(["temperatureF"]);
    expect(fields({ ...FULL, transportType: "frozen", temperatureF: "-5" })).toEqual([]);
    expect(fields({ ...FULL, transportType: "room_temperature", temperatureF: "cold" })).toEqual([]);
  });
  it("an unticked box or a high reading asks for an explanation and says why; with one, nothing is missing", () => {
    const p = submitProblems({ ...FULL, vehicleClean: false, docCoa: false, transportType: "refrigerated", temperatureF: 50 }, TODAY);
    expect(p).toEqual([{ field: "explanation", message: "Explanation: 2 boxes are not ticked and the temperature is above 41°F. Write why; the shipment can still be submitted." }]);
    expect(fields({ ...FULL, vehicleClean: false, explanation: "Swept before loading." })).toEqual([]);
  });
  it("a partial PO needs the Notes", () => {
    expect(fields({ ...FULL, poStatus: "partial" })).toEqual(["notes"]);
    expect(fields({ ...FULL, poStatus: "partial", notes: "Half now, half Friday." })).toEqual([]);
  });
});

describe("reading what the browser sends", () => {
  it("text is trimmed, single-line fields lose doubled spaces, notes keep their line breaks", () => {
    const { data, problems } = parseShipFields({ customerName: "  Acme   Foods ", notes: " line one\nline two ", carrierId: "other", carrierName: "UPS", vehicleClean: true, transportType: "frozen", temperatureF: "-4.5", poStatus: "full", dateShipped: "2026-12-01" });
    expect(problems).toEqual([]);
    expect(data).toEqual({ customerName: "Acme Foods", notes: "line one\nline two", carrierId: null, carrierName: "UPS", vehicleClean: true, transportType: "frozen", temperatureF: -4.5, poStatus: "full", dateShipped: "2026-12-01" });
  });
  it("only fields that were sent are read; anything unknown is ignored", () => {
    expect(parseShipFields({ notes: "x", status: "submitted", reference: "SHIP-1", needsAttention: false, createdById: "someone" }).data).toEqual({ notes: "x" });
    expect(parseShipFields(null)).toEqual({ data: {}, problems: [] });
  });
  it("a wrong shape is refused by field", () => {
    const { problems } = parseShipFields({ dateShipped: "12/01/2026", vehicleClean: "yes", transportType: "ambient", poStatus: "some", temperatureF: "warm", customerName: 5, invoiceNumber: "x".repeat(101) });
    expect(problems.map((p) => p.field)).toEqual(["dateShipped", "customerName", "invoiceNumber", "vehicleClean", "transportType", "temperatureF", "poStatus"]);
  });
  it("the form's values go out whole, except a temperature that is not a number yet", () => {
    const values = formValues({ ...FULL, temperatureF: 38.5, transportType: "refrigerated", carrierId: null });
    expect(values.temperatureF).toBe("38.5");
    expect(values.vehicleClean).toBe(true);
    expect(fieldsPayload(values).temperatureF).toBe("38.5");
    expect("temperatureF" in fieldsPayload({ ...values, temperatureF: "3x" })).toBe(false);
    expect(fieldsPayload({ ...values, temperatureF: "3x" }).customerName).toBe("Acme Foods");
  });
});

describe("customers, invoices and the list", () => {
  it("two spellings are the same when only capitals and spaces differ", () => {
    expect(matchKey(" Acme  Foods ")).toBe(matchKey("ACME FOODS"));
    expect(matchKey("INV-500")).not.toBe(matchKey("INV 500"));
    expect(matchKey(null)).toBe("");
  });
  it("suggestions: one per customer, most recent spelling, A to Z", () => {
    expect(customerSuggestions([
      { customerName: "zeta market", at: "2026-11-01T00:00:00.000Z" }, { customerName: "ACME FOODS", at: "2026-11-02T00:00:00.000Z" }, { customerName: "Acme  Foods", at: "2026-11-20T00:00:00.000Z" },
      { customerName: "acmefoods", at: "2026-11-05T00:00:00.000Z" }, { customerName: "  ", at: "2026-11-30T00:00:00.000Z" },
    ])).toEqual(["Acme Foods", "zeta market"]);
  });
  it("the default range is the last 90 days, counted in calendar days", () => {
    expect(defaultFrom("2026-12-01")).toBe("2026-09-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-11-01", 1)).toBe("2026-11-02"); // the day daylight saving ends
  });
  it("the filters travel in the address and are read back; junk is dropped", () => {
    const query = shipFiltersQuery({ from: "2026-11-01", to: "2026-11-30", q: " acme ", carrier: "UPS", status: "void", attention: true, page: 3 });
    expect(query).toBe("from=2026-11-01&to=2026-11-30&q=acme&carrier=UPS&status=void&attention=1&page=3");
    expect(parseShipFilters(new URLSearchParams(query))).toEqual({ from: "2026-11-01", to: "2026-11-30", q: "acme", carrier: "UPS", status: "void", attention: true, page: 3 });
    expect(shipFiltersQuery({})).toBe("");
    expect(parseShipFilters(new URLSearchParams("from=soon&status=all&page=-1&ids=1,2,3&attention=0"))).toEqual({});
  });
  it("search, carrier and needs-attention; a draft is never 'needs attention'", () => {
    const r = { reference: "SHIP-2026-004", status: "submitted", carrierName: "Old Dominion", customerName: "Acme Foods", invoiceNumber: "INV-88", customerPo: "PO-5", needsAttention: true };
    expect(matchesShipFilters(r, {})).toBe(true);
    for (const q of ["acme", "inv-88", "po-5", "2026-004"]) expect(matchesShipFilters(r, { q }), q).toBe(true);
    expect(matchesShipFilters(r, { q: "zeta" })).toBe(false);
    expect(matchesShipFilters(r, { carrier: "old  dominion" })).toBe(true);
    expect(matchesShipFilters(r, { carrier: "UPS" })).toBe(false);
    expect(matchesShipFilters(r, { attention: true })).toBe(true);
    expect(matchesShipFilters({ ...r, needsAttention: false }, { attention: true })).toBe(false);
    expect(matchesShipFilters({ ...r, status: "draft", reference: null }, { attention: true })).toBe(false);
  });
  it("a draft's age in whole days", () => {
    expect(draftAge("2026-12-01T10:00:00Z", "2026-12-01T18:00:00Z")).toBe("started today");
    expect(draftAge("2026-11-30T10:00:00Z", "2026-12-01T18:00:00Z")).toBe("1 day old");
    expect(draftAge("2026-11-19T10:00:00Z", "2026-12-01T18:00:00Z")).toBe("12 days old");
  });
  it("a change reads in plain words", () => {
    expect(describeShipChange({ field: "temperatureF", from: "38", to: "43.5" })).toBe("Temperature: 38°F → 43.5°F");
    expect(describeShipChange({ field: "docCoa", from: true, to: false })).toBe("COA Included / Extension Letter: Yes → No");
    expect(describeShipChange({ field: "transportType", from: null, to: "room_temperature" })).toBe("Transport type: (empty) → Room Temperature");
    expect(describeShipChange({ field: "dateShipped", from: "2026-12-01", to: "2026-11-30" })).toBe("Date shipped: 12/01/2026 → 11/30/2026");
    expect(describeShipChange({ field: "status", from: "submitted", to: "void" })).toBe("Status: Submitted → Void");
  });
});

describe("permissions: one helper", () => {
  const admin = { id: "a", role: "ADMIN" }, supervisor = { id: "s", role: "SUPERVISOR" }, employee = { id: "e", role: "EMPLOYEE" };
  it("any signed-in user creates, edits any draft, submits and sees everything", () => {
    for (const v of [admin, supervisor, employee]) expect([shippingCan.use(v), shippingCan.create(v), shippingCan.editDraft(v), shippingCan.submit(v), shippingCan.viewAll(v)]).toEqual([true, true, true, true, true]);
    expect(shippingCan.use(null)).toBe(false);
    expect(shippingCan.use({ id: "", role: "ADMIN" })).toBe(false);
  });
  it("discard: its creator or an admin; correct and void: admins; the carrier list: supervisors and admins", () => {
    expect([shippingCan.discardDraft(supervisor, { createdById: "s" }), shippingCan.discardDraft(supervisor, { createdById: "x" }), shippingCan.discardDraft(admin, { createdById: "x" }), shippingCan.discardDraft(employee, { createdById: null })]).toEqual([true, false, true, false]);
    expect([admin, supervisor, employee].map((v) => [shippingCan.correct(v), shippingCan.void(v), shippingCan.editCarriers(v)])).toEqual([[true, true, true], [false, false, true], [false, false, false]]);
  });
});

describe("the database setup", () => {
  const all = SHIPPING_TABLES_SQL.join(";\n");
  it("only adds: three new tables and their indexes, every statement repeatable; no photo table yet", () => {
    expect(SHIPPING_TABLES_SQL).toHaveLength(9);
    expect(SHIPPING_TABLES_SQL.every((s) => /^CREATE (TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS shipping_(carriers|records|events)/.test(s))).toBe(true);
    expect(all).not.toMatch(/\b(ALTER TABLE|ALTER TYPE|DROP |TRUNCATE|INSERT INTO|DELETE FROM|UPDATE \w+ SET)\b/i);
    expect(all).not.toContain("shipping_attachments");
    expect(all).not.toMatch(/facility/i);
    expect(all).not.toMatch(/\bshipments\b/);
  });
  it("the reference is nullable with a unique index, so many drafts can have none", () => {
    expect(all).toMatch(/\n {2}reference +TEXT,\n/);
    expect(all).toContain("CREATE UNIQUE INDEX IF NOT EXISTS shipping_records_reference_key ON shipping_records (reference)");
  });
  it("every user column points at users and is cleared, not blocked, when the user is deleted; events keep their record", () => {
    const userColumns = Array.from(all.matchAll(/^ {2}"(\w+ById|userId)" +TEXT/gm)).map((m) => m[1]);
    expect(userColumns).toHaveLength(9);
    const fks = Array.from(all.matchAll(/FOREIGN KEY \("(\w+)"\) +REFERENCES (\w+)\(id\) ON DELETE (SET NULL|RESTRICT) ON UPDATE CASCADE/g)).map((m) => [m[1], m[2], m[3]]);
    expect(fks.filter(([, t]) => t === "users").map(([c]) => c).sort()).toEqual([...userColumns].sort());
    expect(fks.filter(([, t]) => t === "users").every(([, , rule]) => rule === "SET NULL")).toBe(true);
    expect(fks.filter(([, t]) => t !== "users")).toEqual([["carrierId", "shipping_carriers", "SET NULL"], ["recordId", "shipping_records", "RESTRICT"]]);
  });
  it("the stored temperature: the reading, its unit, the limit used and the out-of-range flag; and the attention fields", () => {
    for (const column of [`"temperatureF"             DOUBLE PRECISION`, `"temperatureUnit"          TEXT NOT NULL DEFAULT 'F'`, `"temperatureLimitF"        DOUBLE PRECISION`, `"temperatureOutOfRange"    BOOLEAN NOT NULL DEFAULT false`,
      `"uncheckedCount"           INTEGER NOT NULL DEFAULT 0`, `"needsAttention"           BOOLEAN NOT NULL DEFAULT false`, `explanation                TEXT NOT NULL DEFAULT ''`]) expect(all).toContain(column);
    for (const f of CHECK_FIELDS) expect(all).toMatch(new RegExp(`"${f}" +BOOLEAN NOT NULL DEFAULT false`));
  });
  it("the Prisma models match the tables, column for column", () => {
    const schema = readFileSync(resolve(__dirname, "../../../prisma/schema.prisma"), "utf8");
    for (const [model, tableName] of [["ShippingCarrier", "shipping_carriers"], ["ShippingRecord", "shipping_records"], ["ShippingEvent", "shipping_events"]]) {
      const block = schema.slice(schema.indexOf(`model ${model} {`), schema.indexOf("\n}", schema.indexOf(`model ${model} {`)));
      expect(block).toContain(`@@map("${tableName}")`);
      const modelColumns = block.split("\n").map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z]\w*$/.test(w) && w !== "model").sort();
      const sql = SHIPPING_TABLES_SQL.find((s) => s.startsWith(`CREATE TABLE IF NOT EXISTS ${tableName} `))!;
      const sqlColumns = sql.split("\n").slice(1).map((l) => l.trim()).filter((l) => !l.startsWith("CONSTRAINT") && l !== ")").map((l) => l.split(/\s+/)[0].replace(/"/g, "")).sort();
      expect(modelColumns, model).toEqual(sqlColumns);
    }
    expect(schema).toMatch(/reference +String\? +@unique\(map: "shipping_records_reference_key"\)/);
    // Phase 2 added the photo table as its own statements; the Phase 1 statements are as they were applied
    expect(schema).toContain("model ShippingAttachment {");
  });
});

describe("not a task form", () => {
  it("it is in neither the task form registry nor the task progress providers", () => {
    expect(Object.keys(TASK_FORM_REGISTRY).some((k) => /ship/i.test(k))).toBe(false);
    expect(Object.keys(PROGRESS_PROVIDERS).some((k) => /ship/i.test(k))).toBe(false);
    expect(Object.keys(TASK_FORM_REGISTRY).filter((k) => TASK_FORM_REGISTRY[k].systemManaged)).toEqual(["quality_capa", "work_order"]);
  });
  it("the shipping code imports no task code", () => {
    for (const file of ["shipping.ts", "shipping-server.ts", "shipping-sql.ts"]) {
      const source = readFileSync(resolve(__dirname, "..", file), "utf8");
      expect(source, file).not.toMatch(/@\/lib\/task|task-form-registry|ruleInstance|taskRule/);
    }
  });
});

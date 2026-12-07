/**
 * CHARACTERIZATION of the Batch Sheet as it was BEFORE the Production Lot became required at final submit.
 * Everything here is about VALID sheets and about drafts, which must not change:
 *
 *   1. POST /api/batch-sheet accepts a complete sheet WITH a lot (the free-text box and the code + number box):
 *      the stored row, the inventory deductions and the task it completes,
 *   2. POST /api/batch-sheet/draft accepts a draft with an empty lot, and with one,
 *   3. the messages the screen's Submit shows (every one except the new lot message), in order,
 *   4. the Packaging Verification result when the values to compare are present (confirmed and flagged).
 *
 * The results are compared with the ones stored next to this file (__snapshots__), which were written by the
 * unchanged code. Real routes over the in-memory database; nothing here reaches a real database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import ts from "typescript";
import { NextRequest } from "next/server";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../app/api/quality/__tests__/memdb"); return { prisma: makePrisma() }; });
vi.mock("@/lib/google-sheets-fetcher", () => ({ fetchSheetRows: vi.fn(async () => ({ rows: [] })), invalidateSheetCache: vi.fn() }));

import { getServerSession } from "next-auth";
import { resetDb, seed, table } from "../../app/api/quality/__tests__/memdb";
import { POST as SUBMIT } from "@/app/api/batch-sheet/route";
import { POST as SAVE_DRAFT } from "@/app/api/batch-sheet/draft/route";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const CLIENT = readFileSync(resolve(__dirname, "../../app/(dashboard)/dashboard/supervisor/batch-sheet/BatchSheetClient.tsx"), "utf8");

export const post = async (handler: (req: NextRequest) => Promise<Response>, body: unknown): Promise<[number, Json]> => {
  const res = await handler(new NextRequest("http://localhost/api/batch-sheet", { method: "POST", body: JSON.stringify(body) }));
  return [res.status, await res.json()];
};
const settle = () => new Promise((r) => setImmediate(r));
/** A row without the values that differ on every run. */
const stable = (row: Json | undefined) => row && Object.fromEntries(Object.entries(row).filter(([k]) => !["id", "createdAt", "updatedAt", "submittedAt", "lastSavedAt", "performedAt"].includes(k)).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
const day = (d: string) => new Date(`${d}T00:00:00Z`);

/** A complete, valid sheet, as the screen sends it at Submit. */
export function sheet(templateId: string, templateName: string, productId: string, lot: string | null, over: Json = {}): Json {
  return {
    templateId, templateName, productId, recipeSnapshot: { version: 3 },
    productionDate: "2026-12-07", productionLot: lot, expirationDate: "2027-07-06", expirationDateAuto: true, shelfLifeMonthsUsed: 7,
    shift: "AM", supervisorName: "IVAN TORRES", numEmployees: "5",
    section1: { initials: "IT", ovens_used: [], calibration: [{ label: "100g", reading: "100", pass: true, deviation: 0, corrective_action: "" }] },
    section2_allergen: { changeover_required: false, final_result: "not_required", swab_attempts: null },
    section3: {
      bowls_produced: 7,
      ingredients: [{ id: "i1", name: "Soluble Dextrin Fiber", unit: "lbs", use_inventory: true, lots: [{ inventory_lot_id: "lot-fiber", lot_number: "AIFSBF22501-9", supplier_name: "AGG, LLC", qty_used_from_this_lot: 143.5 }] }],
      presentations: [{ selected: true, materials: [{ id: "m-wrapper", name: "Wrapper", food_contact: true, total_qty_used: 2, lots: [{ inventory_lot_id: "lot-wrapper", lot_number: "092-0000372779", qty_used: 2, unit: "units", lot_is_other: false }] }] }],
    },
    packagingSnapshot: [{ presentation_id: "p1", materials: ["m-wrapper"] }],
    section4: [{ check_id: "c1", check_type: "weight", unit: "g", sessions: [{ session_number: 1, readings: ["65"], pass: true, initials: "IT", check_time: "7:29 AM" }] }],
    section5: {
      fields: [{ field_id: "f1", label: "Waste", value: "", field_type: "text" }],
      presentation_units: [{ presentation_id: "p1", was_produced: true, total_produced: 189 }],
      packaging_verification: { product_label: { expected: templateName, confirmed: true, discrepancy_value: null, match: true }, allergens: { expected: [], confirmed: true, entered: [], match: true }, lot_number: { expected: lot ?? "", confirmed: true, discrepancy_value: null, match: true }, expiration_date: { expected: "2027-07-06", confirmed: true, discrepancy_value: null, match: true }, all_confirmed: true },
    },
    section6: { release_status: "ready", all_passed: true, supervisor_signature: "data:image/png;base64,AAAA" },
    notes: "", status: "PASS", baseUnitName: "Bowl", baseUnitIsFinished: false,
    ...over,
  };
}

export function world() {
  resetDb();
  seed("user", [{ id: "ivan", name: "Ivan Torres", role: "SUPERVISOR", active: true }, { id: "carlos", name: "Carlos Gomory", role: "ADMIN", active: true }]);
  seed("facility", [{ id: "fac-jb", name: "Julian Bakery" }]);
  seed("product", [{ id: "prod-bar", name: "EW Protein Bar - Almond Butter", isActive: true }, { id: "prod-flat", name: "Flatbread", isActive: true }]);
  seed("batchSheetTemplate", [
    { id: "tpl-free", name: "EW Protein Bar - Almond Butter", productCode: null, productId: "prod-bar", isActive: true, hasExpirationDate: true },
    { id: "tpl-code", name: "Flatbread", productCode: "FLB", productId: "prod-flat", isActive: true, hasExpirationDate: true },
  ]);
  seed("material", [{ id: "mat-fiber", name: "Soluble Dextrin Fiber", minimumStock: null }, { id: "m-wrapper", name: "Wrapper", minimumStock: null }]);
  const lot = { status: "active", expirationDate: null, isConditional: false, receivedDate: day("2026-11-01") };
  seed("inventoryLot", [
    { ...lot, id: "lot-fiber", materialId: "mat-fiber", materialName: "Soluble Dextrin Fiber", lotNumber: "AIFSBF22501-9", unit: "lbs", quantityRemaining: 500 },
    { ...lot, id: "lot-wrapper", materialId: "m-wrapper", materialName: "Wrapper", lotNumber: "092-0000372779", unit: "units", quantityRemaining: 10 },
  ]);
  seed("taskRule", [{ id: "rule-batch", title: "Batch Sheet - Julian Bakery", facilityId: "fac-jb", ownerId: "ivan", triggerType: "PRODUCTION_ANY", formKey: "batch_sheet", recurrenceStart: day("2026-01-01") }]);
  const task = { ruleId: "rule-batch", status: "DUE_TODAY", dueDate: day("2026-12-07"), ownerUserId: null, completedBySubmissionId: null, doneAt: null, doneById: null, completedLate: false, daysLate: null, source: "SCHEDULE", needsAdminReview: false, reviewReason: null };
  seed("ruleInstance", [{ ...task, id: "task-bar", label: "EW Protein Bar - Almond Butter (7 Bowls)" }, { ...task, id: "task-flat", label: "Flatbread (3.5 Bowls)" }]);
}
/** The real database fills a column that was not given with null; the in-memory one leaves it out. Draft rows need this one. */
export const dbDefaults = () => { for (const row of table("batchSheetSubmission")) if (row.recipeSnapshot === undefined) row.recipeSnapshot = null; };
/** Everything a submit can touch, without run-dependent values. */
export const state = () => ({
  sheets: table("batchSheetSubmission").map(stable),
  movements: table("inventoryMovement").map(stable).map((m) => ({ ...m, referenceId: m!.referenceId ? "(the sheet)" : null })),
  lots: table("inventoryLot").map((l) => `${l.id}: ${l.quantityRemaining} ${l.unit}, ${l.status}`),
  tasks: table("ruleInstance").map((t) => `${t.id}: ${t.status}${t.completedBySubmissionId ? ", completed by the sheet" : ""}${t.doneById ? `, by ${t.doneById}` : ""}`),
  taskAudits: table("taskInstanceAudit").map((a) => `${a.instanceId} | ${a.action} | ${a.userId} | ${String(a.note).replace(/submission \S+/, "submission (the sheet)")}`),
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-07T15:30:04Z")); // Monday December 7, 2026, 7:30 AM Pacific
  world();
  session.mockResolvedValue({ user: { id: "ivan", role: "SUPERVISOR", name: "Ivan Torres", email: "ivan@example.com" } });
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

describe("1. final submit of a valid sheet WITH a lot (POST /api/batch-sheet)", () => {
  it.each([
    ["free-text lot box (template without a product code)", "tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", "EWAB-0008"],
    ["code + number box (template with a product code)", "tpl-code", "Flatbread", "prod-flat", "FLB-187"],
  ])("%s: stored row, inventory deductions and the task it completes", async (_name, templateId, templateName, productId, lot) => {
    const [status, body] = await post(SUBMIT, sheet(templateId, templateName, productId, lot));
    await settle();
    expect(status).toBe(201);
    expect({ answer: { ...stable(body), completedInstanceId: body.completedInstanceId }, ...state() }).toMatchSnapshot();
  });
  it("a draft promoted to a final sheet (with a lot): the same row is finished, nothing is duplicated", async () => {
    const [, draft] = await post(SAVE_DRAFT, { ...sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", null), status: undefined, lastActiveSection: 3 });
    dbDefaults();
    const afterDraft = state();
    const [status, body] = await post(SUBMIT, { ...sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", "EWAB-0008"), id: draft.id });
    await settle();
    expect(status).toBe(201);
    expect(body.id).toBe(draft.id);
    expect({ afterDraft, afterSubmit: state() }).toMatchSnapshot();
  });
  it("lots with spaces around them, lower case, or a different format are stored exactly as sent (the route does not rewrite a lot)", async () => {
    const out: Json = {};
    for (const lot of ["  EWAB-0008  ", "ewab-0008", "LOT 12", "7"]) {
      world();
      const [status, body] = await post(SUBMIT, sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", lot));
      out[JSON.stringify(lot)] = `${status} stored ${JSON.stringify(body.productionLot)}, movement reference ${JSON.stringify(table("inventoryMovement")[0]?.referenceNumber)}`;
    }
    expect(out).toMatchSnapshot();
  });
  it("what the route refuses today, with a lot present: every answer", async () => {
    const out: Json = {};
    const good = sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", "EWAB-0008");
    for (const field of ["templateId", "templateName", "productionDate", "shift", "supervisorName"]) for (const value of [undefined, "", null]) {
      world();
      const [status, body] = await post(SUBMIT, { ...good, [field]: value });
      out[`${field} = ${JSON.stringify(value)}`] = `${status} ${JSON.stringify(body)} | sheets stored: ${table("batchSheetSubmission").length}`;
    }
    world();
    session.mockResolvedValue(null);
    out["nobody signed in"] = JSON.stringify(await post(SUBMIT, good));
    session.mockResolvedValue({ user: { id: "ivan", role: "SUPERVISOR" } });
    out["promoting a draft that does not exist"] = JSON.stringify(await post(SUBMIT, { ...good, id: "no-such-draft" }));
    // fields the route does not require: a sheet with a lot and without them is accepted
    for (const field of ["expirationDate", "numEmployees", "section1", "section2_allergen", "section3", "section4", "section5", "section6", "notes", "productId", "status"]) {
      world();
      const [status, body] = await post(SUBMIT, { ...good, [field]: undefined });
      out[`without ${field}`] = `${status} status ${JSON.stringify(body.status)} | sheets stored: ${table("batchSheetSubmission").length}`;
    }
    expect(out).toMatchSnapshot();
  });
});

describe("2. drafts (POST /api/batch-sheet/draft)", () => {
  it("a draft with an empty lot is saved, in every way a lot can be empty; and with a lot", async () => {
    const out: Json = {};
    for (const lot of [undefined, null, "", "   ", "EWAB-0008", "FLB"]) {
      world();
      const [status, body] = await post(SAVE_DRAFT, { ...sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", null), productionLot: lot, status: undefined, lastActiveSection: 5 });
      const row = table("batchSheetSubmission")[0];
      out[`lot ${JSON.stringify(lot)}`] = `${status} | stored status ${row?.status}, lot ${JSON.stringify(row?.productionLot)}, last section ${row?.lastActiveSection} | answer keys: ${Object.keys(body).sort().join(",")}`;
    }
    expect(out).toMatchSnapshot();
  });
  it("saving a draft again updates the same row; a draft deducts nothing and completes no task", async () => {
    const base = { ...sheet("tpl-code", "Flatbread", "prod-flat", null), status: undefined };
    const [, first] = await post(SAVE_DRAFT, base);
    const [status, second] = await post(SAVE_DRAFT, { ...base, id: first.id, numEmployees: "6" });
    expect([status, second.id === first.id]).toEqual([200, true]);
    expect(state()).toMatchSnapshot();
  });
  it("what the draft route refuses today", async () => {
    const base = { ...sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", null), status: undefined };
    const out: Json = {};
    for (const field of ["templateId", "templateName"]) out[`without ${field}`] = JSON.stringify(await post(SAVE_DRAFT, { ...base, [field]: undefined }));
    out["updating a draft that does not exist"] = JSON.stringify(await post(SAVE_DRAFT, { ...base, id: "no-such-draft" }));
    session.mockResolvedValue(null);
    out["nobody signed in"] = JSON.stringify(await post(SAVE_DRAFT, base));
    expect(out).toMatchSnapshot();
  });
});

describe("3. the screen's Submit messages", () => {
  /** The body of handleSubmit, up to where the request is sent. */
  const submit = CLIENT.slice(CLIENT.indexOf("async function handleSubmit()"), CLIENT.indexOf("setSubmitting(true);", CLIENT.indexOf("async function handleSubmit()")));
  it("every message Submit can show, in the order they are checked — all except the Production Lot one", () => {
    const messages = Array.from(submit.matchAll(/setSubmitError\(((?:`[^`]*`)|(?:"[^"]*"))\)/g)).map((m) => m[1]).filter((m) => !/Production Lot is required/.test(m));
    expect(messages).toMatchSnapshot();
  });
  it("the conditions of the Step 5 checks that already existed are word for word the same", () => {
    const from = (needle: string, until: string) => { const a = submit.indexOf(needle); return submit.slice(a, submit.indexOf(until, a) + until.length); };
    expect({
      unitsProduced: from("// Validate per-presentation unit fields", "const missingRequired"),
      requiredTemplateFields: from("const missingRequired", "// Packaging verification"),
      packagingVerification: from("// Packaging verification", "// Require qty for any food contact packaging"),
    }).toMatchSnapshot();
  });
});

describe("4. Packaging Verification when the values to compare are present", () => {
  /** The function exactly as written in the screen's file, run here. */
  const source = CLIENT.slice(CLIENT.indexOf("function computePkgVerification("), CLIENT.indexOf("\n}\n", CLIENT.indexOf("function computePkgVerification(")) + 3);
  const compute = new Function(`${ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}; return computePkgVerification;`)() as (form: Json, selected: Json) => Json;
  const form = (over: Json = {}) => ({
    productionLot: "EWAB-0008", expirationDate: "2027-07-06",
    pkgLabelChoice: "confirmed", pkgLabelDiscrepancy: "", pkgAllergenConfirmed: true, pkgAllergenEdited: ["Almonds", "Eggs"],
    pkgLotState: "confirmed", pkgLotDiscrepancy: "", pkgExpState: "confirmed", pkgExpDiscrepancy: "", ...over,
  });
  const template = (over: Json = {}) => ({ name: "EW Protein Bar - Almond Butter", declaredAllergens: ["Eggs", "Almonds"], hasExpirationDate: true, ...over });
  it("the function's own text has not changed", () => {
    expect(source).toMatchSnapshot();
  });
  it("confirmed, flagged and untouched, for each of the four items, with a lot and an expiration date entered", () => {
    expect({
      "all confirmed": compute(form(), template()),
      "lot flagged": compute(form({ pkgLotState: "discrepancy", pkgLotDiscrepancy: "EWAB-0009" }), template()),
      "lot flagged, nothing typed": compute(form({ pkgLotState: "discrepancy" }), template()),
      "lot not answered": compute(form({ pkgLotState: null }), template()),
      "expiration flagged": compute(form({ pkgExpState: "discrepancy", pkgExpDiscrepancy: "07/2027" }), template()),
      "expiration not answered": compute(form({ pkgExpState: null }), template()),
      "label flagged": compute(form({ pkgLabelChoice: "discrepancy", pkgLabelDiscrepancy: "EW Bar Almond" }), template()),
      "allergens not confirmed, edited to something else": compute(form({ pkgAllergenConfirmed: false, pkgAllergenEdited: ["Eggs"] }), template()),
      "allergens not confirmed, edited to the same": compute(form({ pkgAllergenConfirmed: false }), template()),
      "a product without an expiration date": compute(form({ expirationDate: "", pkgExpState: null }), template({ hasExpirationDate: false })),
      "a lot with spaces around it": compute(form({ productionLot: "  FLB-187 " }), template({ name: "Flatbread" })),
    }).toMatchSnapshot();
  });
});

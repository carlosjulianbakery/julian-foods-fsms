/**
 * Fixtures for the Batch Sheet production-lot tests: the same world and the same complete sheet the
 * characterization test uses (copied, so that file stays exactly as it was committed).
 */
import { NextRequest } from "next/server";
import { resetDb, seed, table } from "../../app/api/quality/__tests__/memdb";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const post = async (handler: (req: NextRequest) => Promise<Response>, body: unknown): Promise<[number, Json]> => {
  const res = await handler(new NextRequest("http://localhost/api/batch-sheet", { method: "POST", body: JSON.stringify(body) }));
  return [res.status, await res.json()];
};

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
  // prod-flat has the product code FLB (the code + number lot box). prod-bar has none, which leaves the free-text box.
  seed("product", [{ id: "prod-bar", name: "EW Protein Bar - Almond Butter", isActive: true, productCode: null }, { id: "prod-flat", name: "Flatbread", isActive: true, productCode: "FLB" }]);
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


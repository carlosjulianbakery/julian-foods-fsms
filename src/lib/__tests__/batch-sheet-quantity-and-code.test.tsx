/**
 * Batch Sheet, two small fixes:
 *   1. an ingredient lot row can no longer have a quantity of 0 or less (screen only);
 *   2. the server's "the product code alone is not a lot" check reads the code of the PRODUCT linked to the
 *      template — the same source the screen uses — and the template's own column only when no product is linked.
 * Real routes over the in-memory database. The project's tests have no browser, so the screen is tested
 * through the functions it calls and by running its dashboard rule exactly as written in the file.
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
import { seed, table } from "../../app/api/quality/__tests__/memdb";
import { POST as SUBMIT } from "@/app/api/batch-sheet/route";
import { POST as SAVE_DRAFT } from "@/app/api/batch-sheet/draft/route";
import {
  isPositiveQuantity, isZeroOrNegativeQuantity, ingredientsWithZeroLotQuantity, zeroLotQuantityMessage, ZERO_LOT_QUANTITY_HINT, LOT_QUANTITY_MUST_BE_POSITIVE,
} from "@/lib/production-lot";
import { sheet, world, state, post } from "./batch-sheet-fixtures";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const read = (rel: string) => readFileSync(resolve(__dirname, rel), "utf8");
const CLIENT = read("../../app/(dashboard)/dashboard/supervisor/batch-sheet/BatchSheetClient.tsx");
const ROUTE = read("../../app/api/batch-sheet/route.ts");
const settle = () => new Promise((r) => setImmediate(r));
const REFUSED = [400, { error: "Production Lot is required." }];

beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-07T15:30:04Z")); // Monday December 7, 2026, 7:30 AM Pacific
  world();
  session.mockResolvedValue({ user: { id: "ivan", role: "SUPERVISOR", name: "Ivan Torres", email: "ivan@example.com" } });
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("FIX 1 — the quantity used from an ingredient lot must be greater than 0", () => {
  it("what counts as a real quantity: a number above 0; not empty, not 0 (also as the remainder '0.000'), not negative", () => {
    for (const v of ["143.5", "0.001", "1", " 2 ", "1e2", 5, 0.25]) expect(isPositiveQuantity(v), JSON.stringify(v)).toBe(true);
    for (const v of ["", "   ", null, undefined, "0", "0.0", "0.000", "-0", "-1", "-0.5", "abc", "NaN", 0, -3]) expect(isPositiveQuantity(v), JSON.stringify(v)).toBe(false);
  });
  it("what is flagged as '0 or less': an entered 0 or negative; an empty box is only unfinished, not flagged", () => {
    for (const v of ["0", "0.0", "0.000", "-0", "-1", "-0.5", 0, -3]) expect(isZeroOrNegativeQuantity(v), JSON.stringify(v)).toBe(true);
    for (const v of ["", "   ", null, undefined, "143.5", "0.001", "abc"]) expect(isZeroOrNegativeQuantity(v), JSON.stringify(v)).toBe(false);
  });
  it("the exact messages", () => {
    expect(ZERO_LOT_QUANTITY_HINT).toBe("If nothing was used from this lot, remove the row.");
    expect(LOT_QUANTITY_MUST_BE_POSITIVE).toBe("Qty Used must be greater than 0.");
    expect(zeroLotQuantityMessage(["Soluble Dextrin Fiber", "Instant Coffee"])).toBe("Step 3 — Qty Used must be greater than 0 for every ingredient lot: Soluble Dextrin Fiber, Instant Coffee. If nothing was used from this lot, remove the row.");
    // the same style as the packaging message that was already there
    expect(CLIENT).toContain("`Step 3 — Qty Used is required for food contact packaging with an inventory lot selected: ${Array.from(new Set(pkgMissingQty)).join(\", \")}.`");
  });
  it("which ingredients are named: each once, in recipe order, only those with a 0 or negative row", () => {
    const lot = (qtyUsed: string) => ({ qtyUsed });
    expect(ingredientsWithZeroLotQuantity([
      { name: "Soluble Dextrin Fiber", inventory_lots: [lot("1000"), lot("0.000")] },
      { name: "Organic Sesame Seeds", inventory_lots: [lot("207"), lot("0"), lot("0.000")] },
      { name: "Almond Butter", inventory_lots: [lot("50")] },
      { name: "Honey", inventory_lots: [lot("")] }, // unfinished, not named here
      { name: "Instant Coffee", inventory_lots: [lot("-2")] },
      { name: "Water", inventory_lots: [] },
    ])).toEqual(["Soluble Dextrin Fiber", "Organic Sesame Seeds", "Instant Coffee"]);
    expect(ingredientsWithZeroLotQuantity([{ name: "Almond Butter", inventory_lots: [lot("50"), lot("12.5")] }])).toEqual([]);
  });

  describe("the release dashboard's rule, run exactly as written in the screen's file", () => {
    /** worstStatus, ccpTypeStatus and computeSection6Items as they are in BatchSheetClient.tsx. */
    const source = CLIENT.slice(CLIENT.indexOf("function worstStatus("), CLIENT.indexOf("const STATUS_CONFIG"));
    const compute = new Function("isPositiveQuantity", `${ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}; return computeSection6Items;`)(isPositiveQuantity) as (form: Json, allergen: Json, selected: Json) => { id: string; status: string }[];
    const lot = (qtyUsed: string, over: Json = {}) => ({ lotNumber: "AIFSBF22501-9", lotId: "lot-fiber", qtyUsed, supplierName: "AGG, LLC", ...over });
    const ing = (name: string, lots: Json[], over: Json = {}) => ({ name, is_wip: false, lot_number: "", wip_lot_verified: null, override_type: "none", override_reason: "", override_reason_other: "", inventory_lots: lots, ...over });
    const traceability = (ingredients: Json[]) => compute(
      { bowlsProduced: "7", ingredients, calibration: [], ccpGroups: [], pkgAllergenConfirmed: true, pkgAllergenEdited: [] },
      { changeover_required: false, swab_attempts: [] }, { declaredAllergens: [] },
    ).find((i) => i.id === "traceability")!.status;

    it("it uses the shared check", () => {
      expect(source).toContain("&& isPositiveQuantity(l.qtyUsed)");
      expect(source).not.toContain('l.qtyUsed.trim() !== ""');
    });
    it("one lot row: a valid quantity completes traceability; empty, 0 and negative do not", () => {
      for (const q of ["143.5", "0.001", "7"]) expect(traceability([ing("Soluble Dextrin Fiber", [lot(q)])]), q).toBe("complete");
      for (const q of ["", "  ", "0", "0.000", "-1", "-0.001"]) expect(traceability([ing("Soluble Dextrin Fiber", [lot(q)])]), JSON.stringify(q)).toBe("in_progress");
    });
    it("several lot rows where one is 0 (the remainder the screen fills in when the first lot already covers everything): not complete", () => {
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("1000"), lot("0.000", { lotNumber: "26051433", lotId: "lot-2" })])])).toBe("in_progress");
      expect(traceability([ing("Organic Sesame Seeds", [lot("207"), lot("0"), lot("0.000")])])).toBe("in_progress");
      expect(traceability([ing("Almond Butter", [lot("50")]), ing("Soluble Dextrin Fiber", [lot("1000"), lot("0.000")])])).toBe("in_progress");
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("1001"), lot("-1")])])).toBe("in_progress");
    });
    it("the same sheet once the 0 row is removed, or once it holds a real quantity: complete", () => {
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("1000")])])).toBe("complete");
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("600"), lot("400.000", { lotNumber: "26051433", lotId: "lot-2" })])])).toBe("complete");
      expect(traceability([ing("Organic Sesame Seeds", [lot("100"), lot("57"), lot("50.000")])])).toBe("complete");
    });
    it("what already made traceability incomplete still does, and nothing else about the rule moved", () => {
      expect(traceability([ing("Soluble Dextrin Fiber", [])])).toBe("in_progress"); // no lot row at all (the units produced are entered, so it has started)
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("143.5", { supplierName: "" })])])).toBe("in_progress");
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("143.5", { lotNumber: "", lotId: "" })])])).toBe("in_progress");
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("143.5", { lotNumber: "", lotId: "__other__" })])])).toBe("in_progress");
      expect(traceability([ing("Soluble Dextrin Fiber", [lot("143.5", { lotNumber: "TYPED-1", lotId: "__other__" })])])).toBe("complete");
      expect(traceability([ing("PreMix", [lot("10")], { is_wip: true, lot_number: "PM-VE-000108", wip_lot_verified: false })])).toBe("pass_with_issues");
    });
  });

  describe("how the screen reports it", () => {
    const submit = CLIENT.slice(CLIENT.indexOf("async function handleSubmit()"), CLIENT.indexOf("setSubmitting(true);", CLIENT.indexOf("async function handleSubmit()")));
    it("Submit: names the ingredients with the message and the hint, before the general 'Pending' message, and sends nothing", () => {
      expect(submit).toContain("const zeroQtyIngredients = ingredientsWithZeroLotQuantity(form.ingredients);\n    if (zeroQtyIngredients.length > 0) {\n      setSubmitError(zeroLotQuantityMessage(zeroQtyIngredients));\n      return;\n    }");
      expect(submit.indexOf("zeroLotQuantityMessage(")).toBeLessThan(submit.indexOf("Complete all sections before submitting. Pending:"));
      expect(submit.indexOf("zeroLotQuantityMessage(")).toBeGreaterThan(submit.indexOf("Reason for change is required for modified ingredients"));
      expect(submit).not.toContain("fetch(");
    });
    it("the dashboard: Submit stays off while traceability is unfinished, as for every Step 3 problem, and the reason is written next to the button", () => {
      expect(CLIENT).toContain("const canSubmit = allResolved && isAllergenDone;");
      expect(CLIENT).toContain("disabled={submitting || !canSubmit}");
      const byButton = CLIENT.slice(CLIENT.indexOf("Complete all sections above before submitting."));
      expect(byButton).toContain("{ingredientsWithZeroLotQuantity(form.ingredients).length > 0 && (");
      expect(byButton).toContain("{zeroLotQuantityMessage(ingredientsWithZeroLotQuantity(form.ingredients))}");
    });
    it("under the row itself: the message in both layouts, with the 'remove the row' hint where there is a row to remove", () => {
      const single = CLIENT.slice(CLIENT.indexOf("onClick={() => addSplitLot(i)}>+ Split lot</button>"), CLIENT.indexOf("// Multi-lot split layout"));
      expect(single).toContain("{isZeroOrNegativeQuantity(lot.qtyUsed) && (");
      expect(single).toContain("data-zero-lot-quantity>{LOT_QUANTITY_MUST_BE_POSITIVE}</p>");
      const multi = CLIENT.slice(CLIENT.indexOf("// Multi-lot split layout"), CLIENT.indexOf("{/* ── SECTION 4"));
      expect(multi).toContain("data-zero-lot-quantity>{LOT_QUANTITY_MUST_BE_POSITIVE} {ZERO_LOT_QUANTITY_HINT}</p>");
      expect(CLIENT.split("data-zero-lot-quantity>").length - 1).toBe(2);
      // the row can be removed: every row after the first has its ✕
      expect(multi).toContain("onClick={() => deleteLot(i, li)}>✕</button>");
    });
    it("where the 0 comes from is unchanged: adding a split lot still fills in the remainder (this fix only stops it being submitted as 0)", () => {
      expect(CLIENT).toContain('inventory_lots: [...ing.inventory_lots, { ...emptyLotEntry(ing.unit), qtyUsed: remainder >= 0 ? remainder.toFixed(3) : "0" }],');
    });
  });

  it("the server was not changed for this fix: a sheet sent with a 0 quantity is still accepted, and that row deducts nothing", async () => {
    const body = sheet("tpl-free", "EW Protein Bar - Almond Butter", "prod-bar", "EWAB-0008");
    body.section3.ingredients[0].lots = [
      { inventory_lot_id: "lot-fiber", lot_number: "AIFSBF22501-9", supplier_name: "AGG, LLC", qty_used_from_this_lot: 143.5 },
      { inventory_lot_id: "lot-wrapper", lot_number: "26051433", supplier_name: "AGG, LLC", qty_used_from_this_lot: 0 },
    ];
    const [status] = await post(SUBMIT, body);
    await settle();
    expect(status).toBe(201);
    expect(state().lots).toEqual(["lot-fiber: 356.5 lbs, active", "lot-wrapper: 8 units, active"]); // 143.5 from the first; the wrapper only its own 2
    expect(ROUTE).not.toMatch(/isPositiveQuantity|zeroLotQuantity|ZERO_LOT/);
    for (const f of ["../../app/api/batch-sheet/draft/route.ts", "../batch-sheet-reconcile.ts"]) expect(read(f), f).not.toContain("production-lot");
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("FIX 2 — the server reads the product code from the linked product", () => {
  /** Adds a template (and, unless told otherwise, its product) to the world. */
  function template(id: string, name: string, templateCode: string | null, product: { id: string; code: string | null } | null) {
    if (product) seed("product", [{ id: product.id, name, isActive: true, productCode: product.code }]);
    seed("batchSheetTemplate", [{ id, name, productCode: templateCode, productId: product?.id ?? null, isActive: true, hasExpirationDate: true }]);
  }
  const submit = (templateId: string, name: string, productId: string | null, lot: unknown) => post(SUBMIT, { ...sheet(templateId, name, productId as string, null), productionLot: lot, productId });

  it("a template whose own code column is EMPTY, linked to a product with the code FLB (26 of 35 in production): 'FLB' and 'FLB-' are refused, 'FLB-123' is accepted", async () => {
    template("tpl-a", "Flatbread (column empty)", null, { id: "prod-a", code: "FLB" });
    for (const lot of ["FLB", "FLB-", "flb-", " FLB - ", "", "   ", null, undefined]) expect(await submit("tpl-a", "Flatbread (column empty)", "prod-a", lot), JSON.stringify(lot)).toEqual(REFUSED);
    expect(table("batchSheetSubmission")).toHaveLength(0);
    const [status, body] = await submit("tpl-a", "Flatbread (column empty)", "prod-a", "FLB-123");
    expect([status, body.productionLot]).toEqual([201, "FLB-123"]);
  });
  it("a template whose own column DIFFERS from its product's code: the product's code decides", async () => {
    template("tpl-b", "PreMix Powder - Egg Espresso", "PG-ES", { id: "prod-b", code: "PM-ESE" });
    for (const lot of ["PM-ESE", "PM-ESE-", "pm-ese -"]) expect(await submit("tpl-b", "PreMix Powder - Egg Espresso", "prod-b", lot), lot).toEqual(REFUSED);
    // the stale column no longer decides anything: its code alone is just some text, which the route does not judge
    for (const lot of ["PM-ESE-00035", "PG-ES-", "PG-ES"]) {
      const [status, body] = await submit("tpl-b", "PreMix Powder - Egg Espresso", "prod-b", lot);
      expect([status, body.productionLot], lot).toEqual([201, lot]);
    }
  });
  it("a template with NO linked product: its own column is used", async () => {
    template("tpl-c", "Old template", "OLD", null);
    for (const lot of ["OLD", "OLD-", ""]) expect(await submit("tpl-c", "Old template", null, lot), lot).toEqual(REFUSED);
    expect((await submit("tpl-c", "Old template", null, "OLD-7"))[0]).toBe(201);
    // and with neither a product nor a column, any text is a lot
    template("tpl-d", "Bare template", null, null);
    expect(await submit("tpl-d", "Bare template", null, "  ")).toEqual(REFUSED);
    expect((await submit("tpl-d", "Bare template", null, "OLD-"))[0]).toBe(201);
  });
  it("a linked product without a code: only an empty lot is refused, even if the template's own column holds a code", async () => {
    template("tpl-e", "No code product", "XYZ", { id: "prod-e", code: null });
    expect(await submit("tpl-e", "No code product", "prod-e", " ")).toEqual(REFUSED);
    expect((await submit("tpl-e", "No code product", "prod-e", "XYZ-"))[0]).toBe(201);
  });
  it("a product whose code has other characters in it (FG:PP:CC32, UMF-JF): the code alone is refused, the code with its number accepted", async () => {
    template("tpl-f", "Protein Powder - Egg Chocolate", null, { id: "prod-f", code: "FG:PP:CC32" });
    template("tpl-g", "Organic PureMonk Ultra Sweetener", null, { id: "prod-g", code: "UMF-JF" });
    for (const lot of ["FG:PP:CC32", "FG:PP:CC32-"]) expect(await submit("tpl-f", "Protein Powder - Egg Chocolate", "prod-f", lot), lot).toEqual(REFUSED);
    for (const lot of ["UMF-JF", "UMF-JF-"]) expect(await submit("tpl-g", "Organic PureMonk Ultra Sweetener", "prod-g", lot), lot).toEqual(REFUSED);
    expect((await submit("tpl-f", "Protein Powder - Egg Chocolate", "prod-f", "FG:PP:CC32-27"))[0]).toBe(201);
    expect((await submit("tpl-g", "Organic PureMonk Ultra Sweetener", "prod-g", "UMF-JF-00031"))[0]).toBe(201);
  });
  it("drafts are still free, and a draft holding only the product's code is refused at final submit", async () => {
    template("tpl-a", "Flatbread (column empty)", null, { id: "prod-a", code: "FLB" });
    const draftBody = { ...sheet("tpl-a", "Flatbread (column empty)", "prod-a", null), productionLot: "FLB-", status: undefined };
    const [status, draft] = await post(SAVE_DRAFT, draftBody);
    expect(status).toBe(201);
    for (const row of table("batchSheetSubmission")) if (row.recipeSnapshot === undefined) row.recipeSnapshot = null;
    expect(await post(SUBMIT, { ...sheet("tpl-a", "Flatbread (column empty)", "prod-a", "FLB-"), id: draft.id })).toEqual(REFUSED);
    expect(table("batchSheetSubmission")[0].status).toBe("DRAFT");
    expect((await post(SUBMIT, { ...sheet("tpl-a", "Flatbread (column empty)", "prod-a", "FLB-188"), id: draft.id }))[0]).toBe(201);
  });
  it("the route: the product first, the template's column only without a linked product; message and everything else as before", () => {
    expect(ROUTE).toContain(".findUnique({ where: { id: templateId }, select: { productCode: true, productId: true } })");
    expect(ROUTE).toContain("? await prisma.product.findUnique({ where: { id: template.productId }, select: { productCode: true } }).catch(() => null)");
    expect(ROUTE).toContain("const productCode = template?.productId ? linkedProduct?.productCode : template?.productCode;");
    expect(ROUTE).toContain("return NextResponse.json({ error: PRODUCTION_LOT_REQUIRED }, { status: 400 });");
    expect(ROUTE).toContain("if (!templateId || !templateName || !productionDate || !shift || !supervisorName) {");
    expect(ROUTE.split("status: 400").length - 1).toBe(3);
    // the template's own column is still there: nothing dropped or migrated
    expect(read("../../../prisma/schema.prisma")).toMatch(/model BatchSheetTemplate \{[^}]*productCode\s+String\?/);
  });
});

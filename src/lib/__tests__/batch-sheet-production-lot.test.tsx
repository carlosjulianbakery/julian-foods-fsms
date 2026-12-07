/**
 * Batch Sheet: the Production Lot is required at final submit, on the screen and on the server; drafts stay
 * free. "Lot on Package" and "Expiration Date on Package" cannot be confirmed while there is nothing entered
 * to compare the package with. Real routes over the in-memory database; nothing reaches a real database.
 *
 * The project's tests have no browser and the form's screen cannot be drawn without one being clicked into,
 * so no click is simulated: the screen is tested through the one check its Submit calls, the buttons it draws,
 * and how the file wires them.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "fs";
import { resolve } from "path";
import ts from "typescript";
import { NextRequest } from "next/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/prisma", async () => { const { makePrisma } = await import("../../app/api/quality/__tests__/memdb"); return { prisma: makePrisma() }; });
vi.mock("@/lib/google-sheets-fetcher", () => ({ fetchSheetRows: vi.fn(async () => ({ rows: [] })), invalidateSheetCache: vi.fn() }));

import { getServerSession } from "next-auth";
import { table } from "../../app/api/quality/__tests__/memdb";
import { POST as SUBMIT } from "@/app/api/batch-sheet/route";
import { POST as SAVE_DRAFT } from "@/app/api/batch-sheet/draft/route";
import { PkgConfirmButtons } from "@/app/(dashboard)/dashboard/supervisor/batch-sheet/BatchSheetClient";
import {
  PRODUCTION_LOT_REQUIRED, PRODUCTION_LOT_REQUIRED_ON_SCREEN, NO_LOT_TO_COMPARE, NO_EXPIRATION_TO_COMPARE, isProductionLotBlank, nothingToCompare,
} from "@/lib/production-lot";
import { sheet, world, state, post, dbDefaults } from "./batch-sheet-fixtures";

type MockFn = ReturnType<typeof vi.fn>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const session = getServerSession as unknown as MockFn;
const read = (rel: string) => readFileSync(resolve(__dirname, rel), "utf8");
const CLIENT = read("../../app/(dashboard)/dashboard/supervisor/batch-sheet/BatchSheetClient.tsx");
const settle = () => new Promise((r) => setImmediate(r));
const FREE = ["tpl-free", "EW Protein Bar - Almond Butter", "prod-bar"] as const; // template without a product code: free-text lot box
const CODE = ["tpl-code", "Flatbread", "prod-flat"] as const; // template with the product code FLB: code + number box
const REFUSED = [400, { error: "Production Lot is required." }];
/** A complete sheet for one of the two templates above, with the given lot. */
const sh = (tpl: readonly [string, string, string], lot: unknown, over: Json = {}) => sheet(tpl[0], tpl[1], tpl[2], lot as string | null, over);

beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-07T15:30:04Z")); // Monday December 7, 2026, 7:30 AM Pacific
  world();
  session.mockResolvedValue({ user: { id: "ivan", role: "SUPERVISOR", name: "Ivan Torres", email: "ivan@example.com" } });
  for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("the one check: is there a production lot?", () => {
  it("nothing, or only spaces, is no lot — whatever the template", () => {
    for (const lot of [undefined, null, "", " ", "    ", "\t", "\n", "   "]) for (const code of [undefined, null, "", "FLB"]) expect(isProductionLotBlank(lot, code), `${JSON.stringify(lot)} / ${code}`).toBe(true);
  });
  it("template with a product code: the code by itself is no lot; the number part must be there", () => {
    for (const lot of ["FLB", "FLB-", "flb", "flb-", " FLB - ", "FLB--", "FLB -", "Flb-  "]) expect(isProductionLotBlank(lot, "FLB"), lot).toBe(true);
    for (const lot of ["FLB-187", "FLB-1", "flb-187", "FLB187", "FLB-0", " FLB-187 ", "FLB-A7"]) expect(isProductionLotBlank(lot, "FLB"), lot).toBe(false);
    // the code is compared as written on the template, upper or lower case, with or without spaces around it
    expect(isProductionLotBlank("FLB-", " flb ")).toBe(true);
    expect(isProductionLotBlank("PM-VE-", "PM-VE")).toBe(true);
    expect(isProductionLotBlank("PM-VE-000108", "PM-VE")).toBe(false);
  });
  it("template with a product code: a lot that does not start with the code is still a lot (its format is not judged)", () => {
    for (const lot of ["LOT-001", "187", "X", "EWAB-0008"]) expect(isProductionLotBlank(lot, "FLB"), lot).toBe(false);
  });
  it("template without a product code: any text that is not just spaces is a lot", () => {
    for (const lot of ["EWAB-0008", "7", "LOT 12", "x", " a ", "FLB", "FLB-", "-", 0, 12]) for (const code of [undefined, null, "", "  "]) expect(isProductionLotBlank(lot, code), `${JSON.stringify(lot)} / ${JSON.stringify(code)}`).toBe(false);
  });
  it("the exact messages", () => {
    expect(PRODUCTION_LOT_REQUIRED_ON_SCREEN).toBe("Production Lot is required before submitting (Step 5).");
    expect(PRODUCTION_LOT_REQUIRED).toBe("Production Lot is required.");
    expect(NO_LOT_TO_COMPARE).toBe("Enter the Production Lot above first: there is nothing to compare the package with yet. You can still flag a discrepancy.");
    expect(NO_EXPIRATION_TO_COMPARE).toBe("Enter the Expiration Date above first: there is nothing to compare the package with yet. You can still flag a discrepancy.");
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("server — POST /api/batch-sheet (final submit)", () => {
  it.each([
    ["free-text box", FREE, [undefined, null, "", " ", "     ", "\t\n"]],
    ["code + number box", CODE, [undefined, null, "", "   ", "FLB", "FLB-", "flb-", " FLB - "]],
  ] as const)("%s: no lot, only spaces%s → 400 \"Production Lot is required.\", and nothing at all is written", async (_name, tpl, lots) => {
    const before = JSON.stringify(state());
    for (const lot of lots) {
      expect(await post(SUBMIT, sh(tpl, lot)), JSON.stringify(lot)).toEqual(REFUSED);
      // also when the request leaves the property out altogether, as a direct call to the route might
      const body = sh(tpl, "x"); delete body.productionLot; if (lot !== undefined) body.productionLot = lot;
      expect(await post(SUBMIT, body), JSON.stringify(lot)).toEqual(REFUSED);
    }
    await settle();
    expect(JSON.stringify(state())).toBe(before); // no sheet, no deduction, no task completed
    expect(table("batchSheetSubmission")).toHaveLength(0);
  });
  it("a call straight to the route with almost nothing but the five fields it always asked for is refused for the lot", async () => {
    const bare = { templateId: "tpl-free", templateName: "EW Protein Bar - Almond Butter", productionDate: "2026-12-07", shift: "AM", supervisorName: "IVAN TORRES" };
    expect(await post(SUBMIT, bare)).toEqual(REFUSED);
    for (const status of ["PASS", "PASS_WITH_ISSUES", "FAIL", "COMPLETE", "IN_PROGRESS", undefined, null]) expect(await post(SUBMIT, { ...bare, status }), String(status)).toEqual(REFUSED);
    expect(table("batchSheetSubmission")).toHaveLength(0);
    // with a lot the same bare call is accepted, exactly as it always was: no other field became required
    const [status, body] = await post(SUBMIT, { ...bare, productionLot: "EWAB-0008" });
    expect([status, body.productionLot, body.status]).toEqual([201, "EWAB-0008", "COMPLETE"]);
  });
  it.each([["free-text box", FREE, "EWAB-0008"], ["code + number box", CODE, "FLB-187"], ["free-text box, one character", FREE, "7"], ["code + number box, lower case", CODE, "flb-187"]] as const)("%s: a valid lot is accepted and stored as sent (%s)", async (_name, tpl, lot) => {
    const [status, body] = await post(SUBMIT, sh(tpl, lot));
    await settle();
    expect(status).toBe(201);
    expect(body.productionLot).toBe(lot);
    expect(table("inventoryMovement").map((m) => m.referenceNumber)).toEqual([lot, lot]);
    expect(state().tasks.filter((t) => t.includes("completed by the sheet"))).toHaveLength(1);
  });
  it("the checks that already existed still answer first, with their own message", async () => {
    for (const field of ["templateId", "templateName", "productionDate", "shift", "supervisorName"]) {
      expect(await post(SUBMIT, { ...sh(FREE, null), [field]: "" }), field).toEqual([400, { error: "Missing required fields" }]);
    }
    session.mockResolvedValue(null);
    expect(await post(SUBMIT, sh(FREE, null))).toEqual([401, { error: "Unauthorized" }]);
  });
  it("no other missing field changes the answer: with a lot, a sheet missing any of them is accepted as before; without a lot it is always the lot message", async () => {
    for (const field of ["expirationDate", "numEmployees", "section1", "section2_allergen", "section3", "section4", "section5", "section6", "notes", "productId", "status", "recipeSnapshot"]) {
      world();
      expect((await post(SUBMIT, { ...sh(FREE, "EWAB-0008"), [field]: undefined }))[0], field).toBe(201);
      world();
      expect(await post(SUBMIT, { ...sh(FREE, " "), [field]: undefined }), field).toEqual(REFUSED);
    }
  });
  it("a template the route cannot find does not change the rule for blank lots", async () => {
    expect(await post(SUBMIT, sheet("tpl-missing", "Unknown", "prod-bar", "  "))).toEqual(REFUSED);
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("drafts stay free — POST /api/batch-sheet/draft", () => {
  const draftOf = (tpl: readonly [string, string, string], lot: unknown, over: Json = {}) => ({ ...sh(tpl, null), productionLot: lot, status: undefined, lastActiveSection: 5, ...over });
  it("a draft without a lot is saved, for both lot boxes and every kind of empty", async () => {
    for (const tpl of [FREE, CODE]) for (const lot of [undefined, null, "", "   ", "FLB", "FLB-"]) {
      world();
      const [status, body] = await post(SAVE_DRAFT, draftOf(tpl, lot));
      expect(status, `${tpl[0]} ${JSON.stringify(lot)}`).toBe(201);
      expect(table("batchSheetSubmission").map((r) => [r.id, r.status])).toEqual([[body.id, "DRAFT"]]);
    }
  });
  it("saved without a lot, saved again without a lot — and then a final submit without a lot is refused, leaving the draft as it was", async () => {
    const [, draft] = await post(SAVE_DRAFT, draftOf(FREE, ""));
    expect((await post(SAVE_DRAFT, draftOf(FREE, "  ", { id: draft.id, numEmployees: "6" })))[0]).toBe(200);
    dbDefaults();
    const before = JSON.stringify(state());
    for (const lot of [null, "", "   "]) expect(await post(SUBMIT, { ...sh(FREE, lot), id: draft.id }), JSON.stringify(lot)).toEqual(REFUSED);
    await settle();
    expect(JSON.stringify(state())).toBe(before);
    expect(table("batchSheetSubmission").map((r) => [r.id, r.status, r.numEmployees])).toEqual([[draft.id, "DRAFT", 6]]);
    // the lot is entered: the same draft is submitted
    const [status, body] = await post(SUBMIT, { ...sh(FREE, "EWAB-0008"), id: draft.id });
    await settle();
    expect([status, body.id, body.status, body.productionLot]).toEqual([201, draft.id, "PASS", "EWAB-0008"]);
    expect(table("batchSheetSubmission")).toHaveLength(1);
    expect(state().tasks).toContain("task-bar: DONE, completed by the sheet, by ivan");
  });
  it("code + number box: a draft holding only the code is refused at final submit, and accepted once the number is there", async () => {
    const [, draft] = await post(SAVE_DRAFT, draftOf(CODE, "FLB-"));
    dbDefaults();
    expect(await post(SUBMIT, { ...sh(CODE, "FLB-"), id: draft.id })).toEqual(REFUSED);
    expect(table("batchSheetSubmission")[0].status).toBe("DRAFT");
    expect((await post(SUBMIT, { ...sh(CODE, "FLB-187"), id: draft.id }))[0]).toBe(201);
  });
  it("the draft route itself was not touched", () => {
    for (const f of ["../../app/api/batch-sheet/draft/route.ts", "../../app/api/batch-sheet/draft/[id]/route.ts"]) { expect(read(f), f).not.toContain("production-lot"); expect(read(f), f).not.toContain("Production Lot is required"); }
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("screen — Submit", () => {
  const submit = CLIENT.slice(CLIENT.indexOf("async function handleSubmit()"), CLIENT.indexOf("setSubmitting(true);", CLIENT.indexOf("async function handleSubmit()")));
  it("Submit checks the lot with the same check as the server and shows the message the way the other Step 5 problems are shown", () => {
    expect(submit).toContain("if (isProductionLotBlank(form.productionLot, selected.productCode)) {\n      setSubmitError(PRODUCTION_LOT_REQUIRED_ON_SCREEN);\n      return;\n    }");
    expect(submit.split("PRODUCTION_LOT_REQUIRED_ON_SCREEN").length - 1).toBe(1);
    // it comes with the Step 5 checks: after the CCP times, before units produced and Packaging Verification
    const at = submit.indexOf("isProductionLotBlank(");
    expect(at).toBeGreaterThan(submit.indexOf("Click 'Record Session'"));
    expect(at).toBeLessThan(submit.indexOf("// Validate per-presentation unit fields"));
    expect(at).toBeLessThan(submit.indexOf("Packaging Verification (Step 5)"));
    // nothing is sent when it fails: the request is built only after every check
    expect(submit).not.toContain("fetch(");
  });
  it("what Submit decides for each kind of lot, in both boxes (the check it calls)", () => {
    const refusedOnScreen = (lot: unknown, code: string | null) => (isProductionLotBlank(lot, code) ? PRODUCTION_LOT_REQUIRED_ON_SCREEN : null);
    for (const lot of ["", "   ", null]) for (const code of [null, "FLB"]) expect(refusedOnScreen(lot, code), `${JSON.stringify(lot)} / ${code}`).toBe("Production Lot is required before submitting (Step 5).");
    expect(refusedOnScreen("FLB-", "FLB")).toBe("Production Lot is required before submitting (Step 5).");
    expect(refusedOnScreen("FLB-187", "FLB")).toBeNull();
    expect(refusedOnScreen("EWAB-0008", null)).toBeNull();
  });
  it("the code + number box can only ever hold nothing or CODE-number, so 'the code alone' cannot be typed there", () => {
    expect(CLIENT).toContain("const lot = num ? `${selected.productCode!.toUpperCase()}-${num}` : \"\";");
  });
  it("the asterisk is on the label of BOTH lot boxes, and no lot label is left without one", () => {
    const section = CLIENT.slice(CLIENT.indexOf("{/* ── Production Lot & Expiration Date ── */}"), CLIENT.indexOf("{/* ── Per-Presentation Unit Production Blocks ── */}"));
    expect(section.split('<label className="label">Production Lot *</label>').length - 1).toBe(2);
    expect(section).not.toContain('<label className="label">Production Lot</label>');
    // one in the branch for templates with a product code, one in the other
    const [withCode, withoutCode] = [section.slice(0, section.indexOf(") : (")), section.slice(section.indexOf(") : ("))];
    expect(withCode).toContain("Production Lot *"); expect(withCode).toContain('type="number"');
    expect(withoutCode).toContain("Production Lot *"); expect(withoutCode).toContain('placeholder="e.g. LOT-001"');
  });
  it("what is sent, and the lot's format, are unchanged", () => {
    expect(CLIENT.split("productionLot:       form.productionLot || null,").length - 1).toBe(2); // the draft save and the final submit
    expect(CLIENT).toContain("onChange={(e) => sf({ productionLot: toUpperCaseInput(e.target.value) })} />");
  });
});

// ════════════════════════════════════════════════════════════════════════════════════════════════════════
describe("screen — Packaging Verification: nothing to compare, nothing to confirm", () => {
  const draw = (state: "confirmed" | "discrepancy" | null, message: string | null = null) => renderToStaticMarkup(<PkgConfirmButtons state={state} onConfirm={() => {}} onFlag={() => {}} nothingToCompare={message} />);
  const buttonsOf = (html: string) => Array.from(html.matchAll(/<button[^>]*>.*?<\/button>/g)).map((m) => m[0]);
  const label = (b: string) => b.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "").trim();

  it("with nothing to compare: Confirm is switched off and says why; Flag discrepancy still works", () => {
    for (const message of [NO_LOT_TO_COMPARE, NO_EXPIRATION_TO_COMPARE]) for (const state of [null, "confirmed", "discrepancy"] as const) {
      const html = draw(state, message);
      const [confirm, flag] = buttonsOf(html);
      expect(confirm).toContain('disabled=""'); expect(confirm).toContain('aria-disabled="true"'); expect(confirm).toContain("cursor-not-allowed");
      expect(label(confirm)).toBe("Confirm — matches package"); // never "Confirmed" while there is nothing to compare
      expect(confirm).not.toContain("bg-emerald-600");
      expect(flag).not.toContain("disabled"); expect(label(flag)).toBe("Flag discrepancy");
      expect(html).toContain(`<p data-nothing-to-compare="true" class="text-[11px] text-amber-700 font-medium">${message}</p>`);
    }
  });
  it("the Confirm button does nothing when switched off, and Flag still calls back", () => {
    const calls: string[] = [];
    const el = PkgConfirmButtons({ state: null, onConfirm: () => calls.push("confirm"), onFlag: () => calls.push("flag"), nothingToCompare: NO_LOT_TO_COMPARE }) as unknown as { props: { children: [{ props: { children: { props: { onClick?: () => void; disabled?: boolean } }[] } }, unknown] } };
    const [confirm, flag] = el.props.children[0].props.children;
    expect(confirm.props.disabled).toBe(true);
    expect(confirm.props.onClick).toBeUndefined();
    flag.props.onClick!();
    expect(calls).toEqual(["flag"]);
  });
  it("once the value is entered: Confirm works again, with no message — and looks exactly as it always did", () => {
    const calls: string[] = [];
    const el = PkgConfirmButtons({ state: null, onConfirm: () => calls.push("confirm"), onFlag: () => calls.push("flag"), nothingToCompare: null }) as unknown as { props: { children: [{ props: { children: { props: { onClick?: () => void; disabled?: boolean } }[] } }, unknown] } };
    const [confirm, flag] = el.props.children[0].props.children;
    expect(confirm.props.disabled).toBe(false);
    confirm.props.onClick!(); flag.props.onClick!();
    expect(calls).toEqual(["confirm", "flag"]);
    for (const state of [null, "confirmed", "discrepancy"] as const) {
      const html = draw(state);
      expect(html).not.toContain("data-nothing-to-compare");
      const [c, f] = buttonsOf(html);
      expect(c).not.toContain('disabled=""');
      expect(label(c)).toBe(state === "confirmed" ? "Confirmed — matches package" : "Confirm — matches package");
      expect(c).toContain(state === "confirmed" ? "bg-emerald-600 border-emerald-600 text-white" : "border-emerald-400 text-emerald-700 bg-white hover:bg-emerald-50");
      expect(f).toContain(state === "discrepancy" ? "bg-[#D64D4D] border-[#D64D4D] text-white" : "border-[#D64D4D]/50 text-[#D64D4D] bg-white hover:bg-red-50");
    }
    // the markup of the two buttons, when nothing is blocked, is the markup the screen had before (commit 9fae8a4)
    expect(draw(null).replace(/ aria-disabled="false"/, "")).toBe(
      '<div class="flex gap-2 mt-2"><button type="button" class="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-sm font-medium transition-colors border-emerald-400 text-emerald-700 bg-white hover:bg-emerald-50">'
      + draw(null).match(/<svg.*?<\/svg>/)![0] + "Confirm — matches package</button>"
      + '<button type="button" class="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-sm font-medium transition-colors border-[#D64D4D]/50 text-[#D64D4D] bg-white hover:bg-red-50">'
      + draw(null).match(/<svg.*?<\/svg>/g)![1] + "Flag discrepancy</button></div>",
    );
  });
  it("when there is something to compare: any entered value counts, spaces alone do not", () => {
    for (const v of [undefined, null, "", "  ", "\t"]) expect(nothingToCompare(v), JSON.stringify(v)).toBe(true);
    for (const v of ["2027-07-06", "EWAB-0008", "x", 0]) expect(nothingToCompare(v), JSON.stringify(v)).toBe(false);
  });
  it("the screen: Lot on Package is blocked by the same lot check as Submit; Expiration on Package by an empty date, only where the template has one", () => {
    expect(CLIENT).toContain("nothingToCompare={isProductionLotBlank(form.productionLot, selected.productCode) ? NO_LOT_TO_COMPARE : null}");
    expect(CLIENT).toContain("nothingToCompare={nothingToCompare(form.expirationDate) ? NO_EXPIRATION_TO_COMPARE : null}");
    // the expiration item, with its buttons, is drawn only for templates that have an expiration date
    const expItem = CLIENT.slice(CLIENT.indexOf("{/* Field 4 — Expiration Date on Package"), CLIENT.indexOf("NO_EXPIRATION_TO_COMPARE : null}"));
    expect(expItem).toContain("{selected.hasExpirationDate && (");
    // Product Label and the allergen declaration are not affected
    expect(CLIENT.split("nothingToCompare={").length - 1).toBe(2);
  });
  it("a confirmation does not outlive the value it confirmed: emptying the lot or the date (or opening an old draft saved that way) un-answers the item", () => {
    const effect = CLIENT.slice(CLIENT.indexOf('// A "Confirmed — matches package" does not outlive'), CLIENT.indexOf("// ── Submit ──"));
    expect(effect).toContain('if (form.pkgLotState === "confirmed" && isProductionLotBlank(form.productionLot, selected.productCode)) sf({ pkgLotState: null });');
    expect(effect).toContain('if (selected.hasExpirationDate && form.pkgExpState === "confirmed" && nothingToCompare(form.expirationDate)) sf({ pkgExpState: null });');
    // a flagged discrepancy is never reset: the flag path keeps working with nothing entered above
    expect(effect).not.toContain('"discrepancy"');
    // and an unanswered item is what Submit already refuses, with the message it always had
    expect(CLIENT).toContain('if (form.pkgLotState === null) missingPkg.push("Lot on Package");');
    expect(CLIENT).toContain('if (selected.hasExpirationDate && form.pkgExpState === null) missingPkg.push("Expiration Date on Package");');
  });
  it("the flag path, end to end in the stored result: flagged with nothing entered above is a recorded discrepancy, never a match", () => {
    const source = CLIENT.slice(CLIENT.indexOf("function computePkgVerification("), CLIENT.indexOf("\n}\n", CLIENT.indexOf("function computePkgVerification(")) + 3);
    const compute = new Function(`${ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText}; return computePkgVerification;`)() as (form: Json, selected: Json) => Json;
    const form = { productionLot: "", expirationDate: "", pkgLabelChoice: "confirmed", pkgLabelDiscrepancy: "", pkgAllergenConfirmed: true, pkgAllergenEdited: [], pkgLotState: "discrepancy", pkgLotDiscrepancy: "EWAB-0009", pkgExpState: "discrepancy", pkgExpDiscrepancy: "07/2027" };
    const result = compute(form, { name: "EW Protein Bar - Almond Butter", declaredAllergens: [], hasExpirationDate: true });
    expect(result.lot_number).toEqual({ expected: "", confirmed: false, discrepancy_value: "EWAB-0009", match: false });
    expect(result.expiration_date).toEqual({ expected: "", confirmed: false, discrepancy_value: "07/2027", match: false });
    expect(result.all_confirmed).toBe(false);
  });
});

describe("what was not touched", () => {
  it("submitted sheets and their print view, drafts, task linking and every other reader of the lot", () => {
    for (const f of [
      "../../app/(dashboard)/dashboard/supervisor/batch-sheet/records/page.tsx", "../../app/api/batch-sheet/draft/route.ts", "../../app/api/batch-sheet/[id]/route.ts", "../batch-sheet-reconcile.ts", "../task-completion.ts",
      "../../app/api/logs/lot-traceability/route.ts", "../../app/api/admin/reprocess-inventory-deductions/route.ts", "../../app/api/batch-sheet-templates/route.ts",
    ]) expect(read(f), f).not.toContain("production-lot");
  });
  it("the submit route gained one check and nothing else: the same single 'Missing required fields' line, the lot still stored as sent", () => {
    const route = read("../../app/api/batch-sheet/route.ts");
    expect(route).toContain("if (!templateId || !templateName || !productionDate || !shift || !supervisorName) {");
    expect(route).toContain("productionLot:     productionLot || null,");
    expect(route.split("status: 400").length - 1).toBe(3); // missing fields, the lot, and the recipe snapshot rule that was already there
    expect(route.split("isProductionLotBlank(").length - 1).toBe(1);
  });
});

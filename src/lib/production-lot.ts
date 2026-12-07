/**
 * Batch Sheet: every product has a production lot, so a final (non-draft) sheet needs one.
 * One check, used by the screen's Submit and by the submit route. Drafts are never checked.
 */

/** What the screen shows when Submit is pressed without a lot. */
export const PRODUCTION_LOT_REQUIRED_ON_SCREEN = "Production Lot is required before submitting (Step 5).";
/** What the submit route answers (status 400) when a final sheet has no lot. */
export const PRODUCTION_LOT_REQUIRED = "Production Lot is required.";
/** Shown under "Lot on Package" / "Expiration Date on Package" while there is nothing entered to compare with. */
export const NO_LOT_TO_COMPARE = "Enter the Production Lot above first: there is nothing to compare the package with yet. You can still flag a discrepancy.";
export const NO_EXPIRATION_TO_COMPARE = "Enter the Expiration Date above first: there is nothing to compare the package with yet. You can still flag a discrepancy.";

/**
 * True when there is no production lot: nothing, only spaces, or — for a template with a product code —
 * the code by itself with no number after it ("FLB", "FLB-", "flb - "). The format of a lot is not judged.
 */
export function isProductionLotBlank(lot: unknown, productCode?: string | null): boolean {
  const text = lot == null ? "" : String(lot).trim();
  if (text === "") return true;
  const code = (productCode ?? "").trim();
  if (code === "") return false;
  if (!text.toUpperCase().startsWith(code.toUpperCase())) return false;
  return text.slice(code.length).replace(/[\s-]/g, "") === "";
}

/** True when a value the package is compared with has not been entered (nothing, or only spaces). */
export function nothingToCompare(value: unknown): boolean {
  return value == null || String(value).trim() === "";
}

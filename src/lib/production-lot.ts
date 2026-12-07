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

// ── Step 3: the quantity used from an ingredient lot ────────────────────────────────────────────────────

/** Shown with every "quantity is 0" message: a lot nothing was taken from does not belong on the sheet. */
export const ZERO_LOT_QUANTITY_HINT = "If nothing was used from this lot, remove the row.";
/** Shown under an ingredient lot row whose quantity is 0 or less. */
export const LOT_QUANTITY_MUST_BE_POSITIVE = "Qty Used must be greater than 0.";

/** True when a quantity is a real amount: a number greater than 0. Empty, 0, "0.000" and negatives are not. */
export function isPositiveQuantity(value: unknown): boolean {
  if (value == null) return false;
  const text = String(value).trim();
  if (text === "") return false;
  const n = Number(text);
  return Number.isFinite(n) && n > 0;
}

/** True when a quantity was entered (or filled in as a remainder) and is 0 or less. An empty box is not: it is simply unfinished. */
export function isZeroOrNegativeQuantity(value: unknown): boolean {
  if (value == null) return false;
  const text = String(value).trim();
  if (text === "") return false;
  const n = Number(text);
  return Number.isFinite(n) && n <= 0;
}

/** The names of the ingredients that have a lot row with a quantity of 0 or less, each once, in recipe order. */
export function ingredientsWithZeroLotQuantity(ingredients: readonly { name: string; inventory_lots: readonly { qtyUsed: string }[] }[]): string[] {
  const names: string[] = [];
  for (const ing of ingredients) {
    if (ing.inventory_lots.some((l) => isZeroOrNegativeQuantity(l.qtyUsed)) && !names.includes(ing.name)) names.push(ing.name);
  }
  return names;
}

/** What Submit and the release dashboard say about them, in the style of the packaging quantity message. */
export function zeroLotQuantityMessage(ingredientNames: readonly string[]): string {
  return `Step 3 — Qty Used must be greater than 0 for every ingredient lot: ${ingredientNames.join(", ")}. ${ZERO_LOT_QUANTITY_HINT}`;
}

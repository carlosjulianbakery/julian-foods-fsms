import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { reconcileBatchSheetTasks, resolveBatchSheetTaskLink } from "@/lib/batch-sheet-reconcile";
import { checkMaterialStockLevel } from "@/lib/inventoryUtils";
import { convertUnit } from "@/lib/unitConversion";
import { PRODUCTION_LOT_REQUIRED, isProductionLotBlank } from "@/lib/production-lot";

export const dynamic = "force-dynamic";

// Statuses that represent a final (non-draft) submission — all trigger inventory deduction.
// COMPLETE = no CCPs; PASS/PASS_WITH_ISSUES/FAIL = CCP-gated batch sheets.
const FINISHED_STATUSES = new Set(["COMPLETE", "PASS", "PASS_WITH_ISSUES", "FAIL"]);

// ─── Shared inventory deduction types ────────────────────────────────────────

type IngLotEntry = {
  lot_id?: string | null;
  inventory_lot_id?: string | null;
  qty_used?: number;
  qty_used_from_this_lot?: number;
  unit?: string;
};

type IngEntry = {
  use_inventory?: boolean;
  unit?: string;       // recipe/batch unit (e.g. "g", "oz", "lbs")
  name?: string;
  lots?: IngLotEntry[];
  inventory_lots?: IngLotEntry[];
};

type PkgLotEntry = {
  inventory_lot_id?: string | null;
  qty_used?: number | null;
  unit?: string | null; // batch sheet unit for this packaging item
};

type PkgMatEntry = {
  id?: string | null;
  name?: string;
  food_contact?: boolean;
  total_qty_used?: number | null;
  lots?: PkgLotEntry[];
};
type PkgPresEntry = { selected?: boolean; materials?: PkgMatEntry[] };

// Compute the lot status after a quantity change
function computeLotStatus(
  lot: { expirationDate: Date | null; isConditional: boolean },
  newQty: number
): string {
  if (newQty <= 0) return "depleted";
  if (lot.expirationDate && lot.expirationDate < new Date()) return "expired";
  if (lot.isConditional) return "conditional";
  return "active";
}

// ─── FIFO deduction helper for non-food-contact packaging ────────────────────

async function deductNfcFIFO(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  materialId: string,
  materialName: string,
  totalQtyToDeduct: number,
  submissionId: string,
  refNumber: string,
  performedById: string
): Promise<{ deducted: number; lotsUsed: number; shortfall: number }> {
  // Idempotency: skip if a FIFO movement already exists for this material + submission
  const existing = await tx.inventoryMovement.findFirst({
    where: { referenceId: submissionId, materialId, movementType: "out_batch_sheet", notes: { contains: "FIFO" } },
  });
  if (existing) {
    console.log(`[FIFO] ${materialName} already deducted for submission ${submissionId} — skipping`);
    return { deducted: 0, lotsUsed: 0, shortfall: 0 };
  }

  const lots = await tx.inventoryLot.findMany({
    where:   { materialId, status: { in: ["active", "low_stock", "conditional"] } },
    orderBy: [{ receivedDate: "asc" }, { createdAt: "asc" }],
  });

  if (!lots.length) {
    console.warn(`[FIFO] No active lots for ${materialName} — ${totalQtyToDeduct} could not be deducted`);
    return { deducted: 0, lotsUsed: 0, shortfall: totalQtyToDeduct };
  }

  let remaining = totalQtyToDeduct;
  let lotsUsed = 0;

  for (const lot of lots) {
    if (remaining <= 0) break;
    if (lot.quantityRemaining <= 0) continue;

    const take = Math.min(lot.quantityRemaining, remaining);
    const newQty = Math.max(0, lot.quantityRemaining - take);

    await tx.inventoryMovement.create({
      data: {
        inventoryLotId:  lot.id,
        materialId:      lot.materialId,
        materialName:    lot.materialName,
        lotNumber:       lot.lotNumber,
        movementType:    "out_batch_sheet",
        quantity:        -Math.abs(take),
        unit:            lot.unit,
        referenceType:   "batch_sheet",
        referenceId:     submissionId,
        referenceNumber: refNumber,
        quantityBefore:  lot.quantityRemaining,
        quantityAfter:   newQty,
        performedById,
        notes:           "Auto-deducted via FIFO (non-food contact packaging)",
      },
    });
    await tx.inventoryLot.update({
      where: { id: lot.id },
      data:  { quantityRemaining: newQty, status: computeLotStatus(lot, newQty) },
    });

    console.log(`[FIFO] ${materialName}: deducted ${take} ${lot.unit} from lot ${lot.lotNumber} (${newQty} remaining)`);
    remaining -= take;
    lotsUsed++;
  }

  if (remaining > 0.0001) {
    console.warn(`[FIFO] Shortfall for ${materialName}: ${remaining.toFixed(4)} ${lots[0]?.unit ?? "units"} could not be deducted (insufficient stock)`);
  }

  return { deducted: totalQtyToDeduct - remaining, lotsUsed, shortfall: remaining };
}

// Processes FIFO deduction for all non-food-contact packaging materials in section3.
// Safe to call retroactively — idempotency is enforced inside deductNfcFIFO.
export async function processNfcPackagingFIFO(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  section3: unknown,
  submissionId: string,
  productionLot: string | null,
  performedById: string
): Promise<Set<string>> {
  const affectedMaterialIds = new Set<string>();
  const refNumber = productionLot ?? submissionId.slice(0, 8).toUpperCase();
  const presentations = (section3 as { presentations?: PkgPresEntry[] })?.presentations ?? [];

  // Sum quantities across all presentations per material before deducting.
  // The same NFC material can appear in multiple presentations (e.g. boxes used
  // for both 20oz Unsliced and 20oz Sliced). Without summing first, the idempotency
  // check inside deductNfcFIFO would skip every presentation after the first.
  const nfcTotals = new Map<string, { name: string; qty: number }>();
  for (const pres of presentations) {
    if (!pres.selected) continue;
    for (const mat of pres.materials ?? []) {
      if (!mat.id || mat.food_contact !== false) continue;
      const qty = mat.total_qty_used ?? mat.lots?.[0]?.qty_used ?? 0;
      if (!qty || qty <= 0) continue;
      const existing = nfcTotals.get(mat.id);
      if (existing) {
        existing.qty += qty;
      } else {
        nfcTotals.set(mat.id, { name: mat.name ?? mat.id, qty });
      }
    }
  }

  // Second pass: run FIFO deduction once per material using the summed total.
  for (const [materialId, { name, qty }] of nfcTotals) {
    const { deducted } = await deductNfcFIFO(
      tx, materialId, name, qty, submissionId, refNumber, performedById
    );
    if (deducted > 0) affectedMaterialIds.add(materialId);
  }

  return affectedMaterialIds;
}

// ─── Core deduction logic (runs inside a Prisma transaction) ─────────────────

export async function processInventoryDeductions(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  section3: unknown,
  submissionId: string,
  productionLot: string | null,
  performedById: string
): Promise<Set<string>> {
  const affectedMaterialIds = new Set<string>();
  const refNumber = productionLot ?? submissionId.slice(0, 8).toUpperCase();

  // ── Ingredients ─────────────────────────────────────────────────────────────
  const ingredients = (section3 as { ingredients?: IngEntry[] })?.ingredients ?? [];

  for (const ing of ingredients) {
    // Support both new lots[] format (canonical) and legacy inventory_lots[] format
    const rawEntries = ing.lots?.length
      ? ing.lots
      : ing.use_inventory
      ? (ing.inventory_lots ?? [])
      : [];

    const batchUnit = ing.unit; // unit the recipe quantity is recorded in

    for (const lotEntry of rawEntries) {
      const lotId = lotEntry.inventory_lot_id ?? lotEntry.lot_id ?? null;
      const rawQty = lotEntry.qty_used_from_this_lot ?? lotEntry.qty_used ?? 0;
      if (!lotId || !rawQty) continue;

      const lot = await tx.inventoryLot.findUnique({ where: { id: lotId } });
      if (!lot) {
        console.warn(`[batch-sheet] ingredient lot ${lotId} not found in DB — skipping deduction`);
        continue;
      }

      // Convert batch recipe unit → inventory lot unit before deducting
      let deductQty = rawQty;
      const inventoryUnit = lot.unit;

      if (batchUnit && inventoryUnit) {
        const conv = convertUnit(rawQty, batchUnit, inventoryUnit);
        if (conv.possible) {
          deductQty = conv.result;
          if (conv.result !== rawQty) {
            console.log(
              `[DEDUCTION] Converted: ${rawQty} ${batchUnit} → ${deductQty.toFixed(4)} ${inventoryUnit}` +
              ` for ${ing.name ?? lotId}`
            );
          }
        } else {
          console.error(
            `[DEDUCTION ERROR] Cannot convert ${batchUnit} → ${inventoryUnit}` +
            ` for ${ing.name ?? lotId} (lot ${lot.lotNumber}). Skipping deduction — manual review needed.`
          );
          continue; // never deduct an unconvertible amount
        }
      }

      const newQty = Math.max(0, lot.quantityRemaining - deductQty);
      await tx.inventoryMovement.create({
        data: {
          inventoryLotId:  lot.id,
          materialId:      lot.materialId,
          materialName:    lot.materialName,
          lotNumber:       lot.lotNumber,
          movementType:    "out_batch_sheet",
          quantity:        -Math.abs(deductQty),
          unit:            inventoryUnit,
          referenceType:   "batch_sheet",
          referenceId:     submissionId,
          referenceNumber: refNumber,
          quantityBefore:  lot.quantityRemaining,
          quantityAfter:   newQty,
          performedById,
          ...(batchUnit && batchUnit !== inventoryUnit
            ? { notes: `Converted from ${rawQty} ${batchUnit}` }
            : {}),
        },
      });
      await tx.inventoryLot.update({
        where: { id: lot.id },
        data:  { quantityRemaining: newQty, status: computeLotStatus(lot, newQty) },
      });
      affectedMaterialIds.add(lot.materialId);
    }
  }

  // ── Packaging ────────────────────────────────────────────────────────────────
  const presentations = (section3 as { presentations?: PkgPresEntry[] })?.presentations ?? [];

  for (const pres of presentations) {
    if (!pres.selected) continue;
    for (const mat of pres.materials ?? []) {
      for (const lotEntry of mat.lots ?? []) {
        const lotId = lotEntry.inventory_lot_id ?? null;
        const rawQty = lotEntry.qty_used ?? 0;
        if (!lotId || !rawQty) continue;

        const lot = await tx.inventoryLot.findUnique({ where: { id: lotId } });
        if (!lot) {
          console.warn(`[batch-sheet] packaging lot ${lotId} not found in DB — skipping deduction`);
          continue;
        }

        // Convert packaging batch unit → inventory lot unit if they differ
        let deductQty = rawQty;
        const batchUnit = lotEntry.unit;
        const inventoryUnit = lot.unit;

        if (batchUnit && inventoryUnit) {
          const conv = convertUnit(rawQty, batchUnit, inventoryUnit);
          if (conv.possible) {
            deductQty = conv.result;
            if (conv.result !== rawQty) {
              console.log(
                `[PKG DEDUCTION] Converted: ${rawQty} ${batchUnit} → ${deductQty.toFixed(4)} ${inventoryUnit}` +
                ` for lot ${lot.lotNumber}`
              );
            }
          } else {
            console.error(
              `[PKG DEDUCTION ERROR] Cannot convert ${batchUnit} → ${inventoryUnit}` +
              ` for lot ${lot.lotNumber}. Skipping deduction — manual review needed.`
            );
            continue;
          }
        }

        const newQty = Math.max(0, lot.quantityRemaining - deductQty);
        await tx.inventoryMovement.create({
          data: {
            inventoryLotId:  lot.id,
            materialId:      lot.materialId,
            materialName:    lot.materialName,
            lotNumber:       lot.lotNumber,
            movementType:    "out_batch_sheet",
            quantity:        -Math.abs(deductQty),
            unit:            inventoryUnit,
            referenceType:   "batch_sheet",
            referenceId:     submissionId,
            referenceNumber: refNumber,
            quantityBefore:  lot.quantityRemaining,
            quantityAfter:   newQty,
            performedById,
            ...(batchUnit && batchUnit !== inventoryUnit
              ? { notes: `Converted from ${rawQty} ${batchUnit}` }
              : {}),
          },
        });
        await tx.inventoryLot.update({
          where: { id: lot.id },
          data:  { quantityRemaining: newQty, status: computeLotStatus(lot, newQty) },
        });
        affectedMaterialIds.add(lot.materialId);
      }
    }
  }

  // ── Non-food contact packaging (FIFO auto-deduction) ─────────────────────────
  const nfcIds = await processNfcPackagingFIFO(tx, section3, submissionId, productionLot, performedById);
  nfcIds.forEach((id) => affectedMaterialIds.add(id));

  return affectedMaterialIds;
}

// ─── WIP inventory lot creation ───────────────────────────────────────────────
// When a WIP (internal) product batch sheet is submitted, create an inventory
// lot for the produced material. Quantity = total input weight from section3
// ingredients (dry-blend yield ≈ 100%). Idempotent — skipped if a lot with the
// same lot number already exists for this material.

async function createWipInventoryLot(
  productId: string,
  submission: { id: string; productionLot: string | null; productionDate: Date },
  section3: unknown,
  performedById: string
) {
  const wipMaterial = await prisma.material.findFirst({
    where: { sourceProductId: productId, materialType: "wip" },
    select: { id: true, name: true, unit: true },
  });
  if (!wipMaterial || !submission.productionLot) return;

  // Total output quantity = sum of ingredient quantities converted to WIP material's unit
  const wipUnit = wipMaterial.unit ?? "lb";
  const ingredients =
    (section3 as { ingredients?: Array<{ unit?: string; lots?: Array<{ qty_used_from_this_lot?: number }> }> })
      ?.ingredients ?? [];
  let totalQty = 0;
  for (const ing of ingredients) {
    const ingUnit = ing.unit;
    for (const lot of ing.lots ?? []) {
      const qty = lot.qty_used_from_this_lot ?? 0;
      if (!qty) continue;
      if (!ingUnit) {
        totalQty += qty; // no unit info — assume same as WIP unit
      } else {
        const conv = convertUnit(qty, ingUnit, wipUnit);
        if (conv.possible) {
          totalQty += conv.result;
        } else {
          console.error(`[WIP qty] Cannot convert ${ingUnit} → ${wipUnit}; skipping contribution`);
        }
      }
    }
  }

  // Check for an existing lot with the same material + lot number.
  // Two batch sheets with the same lot number are part of the same production lot —
  // add this submission's quantity to the existing lot rather than discarding it.
  const existing = await prisma.inventoryLot.findFirst({
    where: { materialId: wipMaterial.id, lotNumber: submission.productionLot },
    select: { id: true, quantityRemaining: true, quantityReceived: true },
  });

  if (existing) {
    const newQty = existing.quantityRemaining + totalQty;
    const newStatus = newQty > 0 ? "active" : "depleted";
    try {
      await prisma.$transaction([
        prisma.inventoryLot.update({
          where: { id: existing.id },
          data: {
            quantityRemaining: newQty,
            quantityReceived:  existing.quantityReceived + totalQty,
            status:            newStatus,
          },
        }),
        prisma.inventoryMovement.create({
          data: {
            inventoryLotId:  existing.id,
            materialId:      wipMaterial.id,
            materialName:    wipMaterial.name,
            lotNumber:       submission.productionLot,
            movementType:    "in_receiving",
            quantity:        totalQty,
            unit:            wipUnit,
            referenceType:   "batch_sheet",
            referenceId:     submission.id,
            referenceNumber: submission.productionLot,
            quantityBefore:  existing.quantityRemaining,
            quantityAfter:   newQty,
            performedById,
          },
        }),
      ]);
    } catch (err) {
      console.error(`[batch-sheet] WIP lot update failed for existing lot ${existing.id}:`, err);
    }
    return;
  }

  const lot = await prisma.inventoryLot.create({
    data: {
      materialId:        wipMaterial.id,
      materialName:      wipMaterial.name,
      supplierName:      "Julian Bakery",
      supplierId:        null,
      lotNumber:         submission.productionLot,
      quantityReceived:  totalQty,
      quantityRemaining: totalQty,
      unit:              wipMaterial.unit ?? "lb",
      receivedDate:      submission.productionDate,
      status:            totalQty > 0 ? "active" : "depleted",
    },
  });

  await prisma.inventoryMovement.create({
    data: {
      inventoryLotId:  lot.id,
      materialId:      wipMaterial.id,
      materialName:    wipMaterial.name,
      lotNumber:       lot.lotNumber,
      movementType:    "in_receiving",
      quantity:        totalQty,
      unit:            lot.unit,
      referenceType:   "batch_sheet",
      referenceId:     submission.id,
      referenceNumber: submission.productionLot,
      quantityBefore:  0,
      quantityAfter:   totalQty,
      performedById,
    },
  });
}

// GET — all submissions excluding drafts (for records pages)
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const isAdmin = (session.user as { role?: string })?.role === "ADMIN";

    const submissions = await prisma.batchSheetSubmission.findMany({
      where: { status: { not: "DRAFT" } },
      orderBy: { submittedAt: "desc" },
      include: {
        submittedBy: { select: { name: true, email: true } },
        template:    { select: { name: true, hasExpirationDate: true } },
      },
    });

    // Strip admin-only fields from non-admin responses
    const result = isAdmin
      ? submissions
      : submissions.map(({ adminNotes: _an, adminNotesUpdatedByName: _nb, adminNotesUpdatedAt: _nat, ...rest }) => rest);

    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[GET /api/batch-sheet]", msg);
    return NextResponse.json({ error: "Internal server error", detail: msg }, { status: 500 });
  }
}

// POST — create a new complete submission, or promote an existing draft to complete.
// If body contains `id`, the draft with that id is updated (must belong to the caller and be DRAFT status).
export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const user = session.user as { id: string; role: string };

    const body = await req.json();
    const {
      id,
      templateId, templateName,
      productionDate, productionLot, expirationDate, shift,
      supervisorName, numEmployees,
      section1, section2_allergen, section3, section4, section5, section6,
      notes, status,
      productId, recipeSnapshot,
      expirationDateAuto, shelfLifeMonthsUsed, packagingSnapshot,
      baseUnitName, baseUnitIsFinished,
    } = body;

    if (!templateId || !templateName || !productionDate || !shift || !supervisorName) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Every product has a production lot: a final (non-draft) sheet without one is refused.
    // Nothing, only spaces, or the template's product code with no number after it all count as "no lot".
    // Drafts are saved by the draft route and are not checked.
    if (String(status ?? "COMPLETE") !== "DRAFT") {
      // The product code comes from the product linked to the template (the Products registry), the same
      // source the screen uses. The template's own code column is used only when no product is linked.
      const template = await prisma.batchSheetTemplate
        .findUnique({ where: { id: templateId }, select: { productCode: true, productId: true } })
        .catch(() => null);
      const linkedProduct = template?.productId
        ? await prisma.product.findUnique({ where: { id: template.productId }, select: { productCode: true } }).catch(() => null)
        : null;
      const productCode = template?.productId ? linkedProduct?.productCode : template?.productCode;
      if (isProductionLotBlank(productionLot, productCode)) {
        return NextResponse.json({ error: PRODUCTION_LOT_REQUIRED }, { status: 400 });
      }
    }

    // Merge shelf-life / auto-expiration metadata into section1 JSONB
    const enrichedSection1 = section1
      ? {
          ...section1,
          ...(expirationDateAuto !== undefined && { expiration_date_auto: expirationDateAuto }),
          ...(shelfLifeMonthsUsed != null && { shelf_life_months_used: shelfLifeMonthsUsed }),
        }
      : null;

    const taskLinkId = await resolveBatchSheetTaskLink((body as Record<string, unknown>).taskId, prisma)
      .catch(() => null);

    const data = {
      templateId,
      templateName,
      productionDate:    new Date(productionDate),
      productionLot:     productionLot || null,
      expirationDate:    expirationDate ? new Date(expirationDate) : null,
      shift,
      supervisorName,
      numEmployees:      numEmployees ? parseInt(numEmployees) : null,
      section1:          enrichedSection1 ?? null,
      section2_allergen: section2_allergen ?? null,
      section3:          section3 ? { ...section3, packaging_snapshot: packagingSnapshot ?? null } : null,
      section4:          section4 ?? null,
      section5:          section5 ?? null,
      section6:          section6 ?? null,
      notes:             notes || null,
      status:            status ?? "COMPLETE",
      lastSavedAt:       new Date(),
      productId:         productId ?? null,
      recipeSnapshot:    recipeSnapshot ?? null,
      baseUnitName:           baseUnitName || "Bowl",
      baseUnitIsFinished:     baseUnitIsFinished ?? false,
      // Opened from a task's Start button: remember which task. Never cleared by a later save without one.
      ...(taskLinkId ? { taskInstanceId: taskLinkId } : {}),
    };

    let submission;
    if (id) {
      // Promote existing draft → completed
      const existing = await prisma.batchSheetSubmission.findFirst({
        where: { id, submittedById: user.id, status: "DRAFT" },
        select: { id: true, recipeSnapshot: true },
      });
      if (!existing) {
        return NextResponse.json({ error: "Draft not found" }, { status: 404 });
      }
      // Immutability: once a recipeSnapshot is locked in, it cannot be overwritten
      if (existing.recipeSnapshot !== null && recipeSnapshot !== undefined && recipeSnapshot !== null) {
        const sameRef = JSON.stringify(existing.recipeSnapshot) === JSON.stringify(recipeSnapshot);
        if (!sameRef) {
          return NextResponse.json(
            { error: "recipeSnapshot is immutable once set on a submission" },
            { status: 400 }
          );
        }
      }
      // If already set on the draft, preserve the original snapshot
      const finalData = existing.recipeSnapshot !== null
        ? { ...data, recipeSnapshot: existing.recipeSnapshot, submittedAt: new Date() }
        : { ...data, submittedAt: new Date() };
      submission = await prisma.batchSheetSubmission.update({
        where: { id },
        data: finalData,
      });
    } else {
      submission = await prisma.batchSheetSubmission.create({
        data: { ...data, submittedById: user.id },
      });
    }

    // Deduct inventory for all finished submissions (COMPLETE, PASS, PASS_WITH_ISSUES, FAIL).
    // The submission record is saved before this block so a failed deduction never blocks the supervisor.
    // All movements are wrapped in a single transaction — either all lots deduct or none do.
    let affectedMaterialIds = new Set<string>();
    let completedInstanceId: string | null = null;
    if (FINISHED_STATUSES.has(String(data.status))) {
      try {
        affectedMaterialIds = await prisma.$transaction((tx) =>
          processInventoryDeductions(tx, section3, submission.id, submission.productionLot, user.id)
        );
      } catch (txErr) {
        console.error(
          `[batch-sheet] inventory deduction failed for submission ${submission.id} — ` +
          `manual reprocess may be needed. Error:`,
          txErr
        );
      }

      // Check minimum stock levels for all materials touched by this submission
      if (affectedMaterialIds.size > 0) {
        await Promise.all(
          Array.from(affectedMaterialIds).map((matId) => checkMaterialStockLevel(matId))
        );
      }

      try {
        // One rule for linking sheets to tasks, shared with the calendar sync and the nightly cron
        const sweep = await reconcileBatchSheetTasks({
          prismaClient: prisma,
          source: "on submit",
          includeSubmissionId: submission.id,
        });
        completedInstanceId = sweep.completed.find((c) => c.submissionId === submission.id)?.instanceId ?? null;
      } catch (e) { console.error("[rule-instance-complete] batch_sheet:", e); }

      // Create inventory lot for WIP (internal) products when their batch sheet is submitted.
      // The lot quantity = total input weight in section3 (dry blend ≈ 100% yield).
      if (productId && submission.productionLot) {
        createWipInventoryLot(productId, submission, section3, user.id).catch((e) =>
          console.error("[batch-sheet] WIP lot creation failed:", e)
        );
      }
    }

    return NextResponse.json({ ...submission, completedInstanceId: completedInstanceId ?? null }, { status: 201 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[POST /api/batch-sheet]", msg);
    return NextResponse.json({ error: "Internal server error", detail: msg }, { status: 500 });
  }
}

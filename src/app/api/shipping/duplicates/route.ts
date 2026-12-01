import { NextRequest } from "next/server";
import { findDuplicates, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";

// GET /api/shipping/duplicates?invoice=…&except=<id> — other shipments with the same invoice number (a warning, never a block).
export const GET = (req: NextRequest) =>
  shippingRoute(async (actor) => ({ duplicates: await findDuplicates(actor, req.nextUrl.searchParams.get("invoice"), req.nextUrl.searchParams.get("except")) }));

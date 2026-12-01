import { NextRequest } from "next/server";
import { shippingRoute, submitShipment } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// POST /api/shipping/[id]/submit — submit a draft (any user): the fields plus expectedUpdatedAt. The shipment gets its
// SHIP-YYYY-NNN reference here and is locked. 422 with the list of what is missing when it cannot be submitted yet.
export const POST = (req: NextRequest, { params }: Ctx) => shippingRoute(async (actor) => submitShipment(actor, params.id, await req.json().catch(() => null)));

import { NextRequest } from "next/server";
import { correctShipment, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// POST /api/shipping/[id]/correct — an admin corrects a submitted shipment: the changed fields, a required reason and
// expectedUpdatedAt. The change log keeps each old and new value with the reason.
export const POST = (req: NextRequest, { params }: Ctx) => shippingRoute(async (actor) => correctShipment(actor, params.id, await req.json().catch(() => null)));

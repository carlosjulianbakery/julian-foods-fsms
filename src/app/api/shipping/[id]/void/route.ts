import { NextRequest } from "next/server";
import { shippingRoute, voidShipment } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// POST /api/shipping/[id]/void — an admin voids a submitted shipment: { reason, expectedUpdatedAt }. It is kept, read-only.
export const POST = (req: NextRequest, { params }: Ctx) => shippingRoute(async (actor) => voidShipment(actor, params.id, await req.json().catch(() => null)));

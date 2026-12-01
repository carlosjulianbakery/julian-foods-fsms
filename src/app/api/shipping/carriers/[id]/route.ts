import { NextRequest } from "next/server";
import { shippingRoute, updateCarrier } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// PATCH /api/shipping/carriers/[id] — rename, retire or bring back a carrier: { name?, retired? } (supervisors and admins).
// Carriers are never deleted.
export const PATCH = (req: NextRequest, { params }: Ctx) => shippingRoute(async (actor) => updateCarrier(actor, params.id, await req.json().catch(() => null)));

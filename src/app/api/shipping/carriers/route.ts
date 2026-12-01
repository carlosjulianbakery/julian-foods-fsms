import { NextRequest } from "next/server";
import { addCarrier, listCarriers, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";

// GET /api/shipping/carriers — the whole carrier list, retired ones included, for the editor (supervisors and admins).
export const GET = () => shippingRoute((actor) => listCarriers(actor));

// POST /api/shipping/carriers — add a carrier: { name } (supervisors and admins).
export const POST = (req: NextRequest) => shippingRoute(async (actor) => addCarrier(actor, await req.json().catch(() => null)), 201);

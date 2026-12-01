import { NextRequest } from "next/server";
import { discardDraft, getShipment, saveDraft, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// GET /api/shipping/[id] — one shipment with its change log and any other shipment with the same invoice number.
export const GET = (_req: NextRequest, { params }: Ctx) => shippingRoute((actor) => getShipment(actor, params.id));

// PATCH /api/shipping/[id] — autosave of a draft (any user, any draft): the fields plus expectedUpdatedAt.
// 409 with the latest version when someone else saved in the meantime; 409 once the shipment is submitted.
export const PATCH = (req: NextRequest, { params }: Ctx) => shippingRoute(async (actor) => saveDraft(actor, params.id, await req.json().catch(() => null)));

// DELETE /api/shipping/[id] — discard a draft (its creator or an admin). A submitted shipment is never deleted.
export const DELETE = (_req: NextRequest, { params }: Ctx) => shippingRoute((actor) => discardDraft(actor, params.id));

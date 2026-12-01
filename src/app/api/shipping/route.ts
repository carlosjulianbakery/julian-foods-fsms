import { NextRequest } from "next/server";
import { parseShipFilters } from "@/lib/shipping";
import { createDraft, listShipments, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";

// GET /api/shipping — the log of shipments, for any signed-in user. The filters come in the address and are applied
// on the server: from, to (date shipped; the last 90 days by default), q (customer, invoice number, PO, reference),
// carrier, status (draft | submitted | void), attention=1, page.
export const GET = (req: NextRequest) => shippingRoute((actor) => listShipments(actor, parseShipFilters(req.nextUrl.searchParams)));

// POST /api/shipping — "New shipment": creates a draft on the server straight away (201), or reopens this person's
// own untouched empty draft (200). The date, the creator and the time are set by the server.
export const POST = () => shippingRoute((actor) => createDraft(actor), (out) => (out.reopened ? 200 : 201));

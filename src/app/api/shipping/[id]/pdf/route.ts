import { NextRequest } from "next/server";
import { shipmentPdf, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// GET /api/shipping/[id]/pdf — the page layout of this shipment's PDF and its file name: { html, filename }.
// The browser turns it into the PDF file with the 624 exporter. Submitted and void shipments only: a draft has no PDF (409).
export const GET = (_req: NextRequest, { params }: Ctx) => shippingRoute((actor) => shipmentPdf(actor, params.id));

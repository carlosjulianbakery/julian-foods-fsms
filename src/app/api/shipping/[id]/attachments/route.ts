import { NextRequest } from "next/server";
import { addAttachment, shippingRoute } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// POST /api/shipping/[id]/attachments — record an uploaded file on its shipment: { fileName, fileUrl, fileSize, mimeType, description? }.
// Who may add (anyone on a draft, an admin once submitted, nobody once void), the type, the size and the limit of ten are checked again here.
export const POST = (req: NextRequest, { params }: Ctx) => shippingRoute(async (actor) => addAttachment(actor, params.id, await req.json().catch(() => null)), 201);

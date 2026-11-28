import { NextRequest } from "next/server";
import { addAttachment, workOrderRoute } from "@/lib/work-orders-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// POST /api/work-orders/[id]/attachments — record an uploaded file on its work order:
// { kind: "problem" | "repair", fileName, fileUrl, fileSize, mimeType, description? }. Who may add, the type, the size and
// the limit are checked again here.
export const POST = (req: NextRequest, { params }: Ctx) => workOrderRoute(async (actor) => addAttachment(actor, params.id, await req.json().catch(() => null)), 201);

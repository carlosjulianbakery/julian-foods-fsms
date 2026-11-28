import { NextRequest } from "next/server";
import { workOrderPdf, workOrderRoute } from "@/lib/work-orders-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// GET /api/work-orders/[id]/pdf — the page layout of this work order's PDF and its file name: { html, filename }.
// The browser turns it into the PDF file with the 624 exporter. Same visibility as the record (404 otherwise).
export const GET = (_req: NextRequest, { params }: Ctx) => workOrderRoute((actor) => workOrderPdf(actor, params.id));

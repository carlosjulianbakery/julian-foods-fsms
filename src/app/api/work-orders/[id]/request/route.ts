import { NextRequest } from "next/server";
import { editWorkOrderRequest, requestEditDuplicates, workOrderRoute } from "@/lib/work-orders-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// PATCH /api/work-orders/[id]/request — edit the request after it was opened: { requestType?, equipmentId | "other",
// equipmentName?, problem?, priority?, reason?, expectedRequestUpdatedAt }. The requester or an admin while the work order
// is Open or In progress; an admin only, with a reason, to change the priority or to correct a Completed / Cancelled one.
// The facility is never editable. 409 when someone else edited the request in the meantime (its own version: a Step 2
// save never causes it).
export const PATCH = (req: NextRequest, { params }: Ctx) => workOrderRoute(async (actor) => editWorkOrderRequest(actor, params.id, await req.json().catch(() => null)));

// GET /api/work-orders/[id]/request?equipmentId=&equipmentName= — the open work orders for the equipment an edit would
// give this one, itself left out. A warning shown in the edit form; it never blocks.
export const GET = (req: NextRequest, { params }: Ctx) =>
  workOrderRoute((actor) => requestEditDuplicates(actor, params.id, req.nextUrl.searchParams.get("equipmentId") || null, req.nextUrl.searchParams.get("equipmentName") ?? ""));

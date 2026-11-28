import { NextRequest } from "next/server";
import { parseWorkOrderFilters } from "@/lib/work-orders-export";
import { refusalResponse, workOrderActor, workOrderExport } from "@/lib/work-orders-server";

export const dynamic = "force-dynamic";

// GET /api/work-orders/export — the list as a CSV file. The list's filters come in the address and are applied again
// here, on the server, over the work orders this person is allowed to see; the browser never says which to export.
export async function GET(req: NextRequest) {
  const auth = await workOrderActor();
  if (auth.response) return auth.response;
  try {
    const { csv, filename } = await workOrderExport(auth.actor, parseWorkOrderFilters(req.nextUrl.searchParams));
    return new Response(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (e) {
    return refusalResponse(e, "Could not prepare the export.");
  }
}

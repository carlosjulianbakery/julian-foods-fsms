import { NextRequest } from "next/server";
import { parseShipFilters } from "@/lib/shipping";
import { refusalResponse, shipmentExport, shippingViewer } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";

// GET /api/shipping/export — the log as a CSV file. The list's filters come in the address and are applied again here,
// on the server, by the same function the list uses; the browser never says which shipments to export.
export async function GET(req: NextRequest) {
  const auth = await shippingViewer();
  if (auth.response) return auth.response;
  try {
    const { csv, filename } = await shipmentExport(auth.actor, parseShipFilters(req.nextUrl.searchParams));
    return new Response(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (e) {
    return refusalResponse(e, "Could not prepare the export.");
  }
}

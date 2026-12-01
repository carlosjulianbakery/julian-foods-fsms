import { NextRequest } from "next/server";
import { get } from "@vercel/blob";
import { attachmentFile, refusalResponse, removeAttachment, shippingRoute, shippingViewer } from "@/lib/shipping-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string; attachmentId: string } };

// GET /api/shipping/[id]/attachments/[attachmentId] — the file itself, streamed after the same check as the record
// (any signed-in, active user); 404 when the shipment or the file does not exist. Add ?download=1 to save it.
// This is the only way to a file: its storage address is never sent to the browser.
export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await shippingViewer();
  if (auth.response) return auth.response;
  try {
    const row = await attachmentFile(auth.actor, params.id, params.attachmentId);
    const result = await get(row.fileUrl, { access: "private" });
    if (!result) return new Response("Not found", { status: 404 });
    const name = encodeURIComponent(row.fileName).replace(/%20/g, " ");
    const download = req.nextUrl.searchParams.get("download") === "1";
    return new Response(result.stream as ReadableStream, {
      headers: {
        "Content-Type": row.mimeType || result.blob.contentType || "application/octet-stream",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return refusalResponse(e, "Could not open the file.");
  }
}

// DELETE /api/shipping/[id]/attachments/[attachmentId] — remove a file: anyone while the shipment is a draft, only an
// admin once it is submitted, nobody once it is void. Logged in the change log; the stored file is deleted too.
export const DELETE = (_req: NextRequest, { params }: Ctx) => shippingRoute((actor) => removeAttachment(actor, params.id, params.attachmentId));

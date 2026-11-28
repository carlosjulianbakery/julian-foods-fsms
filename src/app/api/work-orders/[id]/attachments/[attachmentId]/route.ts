import { NextRequest } from "next/server";
import { get } from "@vercel/blob";
import { attachmentFile, refusalResponse, removeAttachment, workOrderActor, workOrderRoute } from "@/lib/work-orders-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string; attachmentId: string } };

// GET /api/work-orders/[id]/attachments/[attachmentId] — the file itself, streamed after the same check as the record:
// requester, assignee, supervisor or admin; anyone else gets 404. Add ?download=1 to save it. This is the only way to
// a file: its storage address is never sent to the browser.
export async function GET(req: NextRequest, { params }: Ctx) {
  const auth = await workOrderActor();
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

// DELETE /api/work-orders/[id]/attachments/[attachmentId] — remove a file: the person who added it (while the work order
// is open or in progress) or an admin. Logged in the change log; the stored file is deleted too.
export const DELETE = (_req: NextRequest, { params }: Ctx) => workOrderRoute((actor) => removeAttachment(actor, params.id, params.attachmentId));

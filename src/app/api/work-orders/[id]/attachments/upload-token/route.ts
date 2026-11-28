import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { NextRequest, NextResponse } from "next/server";
import { attachmentTokenOptions, refusalResponse, workOrderActor } from "@/lib/work-orders-server";

export const dynamic = "force-dynamic";
type Ctx = { params: { id: string } };

// POST /api/work-orders/[id]/attachments/upload-token — a short-lived token for one direct upload from the browser.
// Before a token is given: the person must be allowed to see this work order and to add this kind of file to it now,
// and the type, the size and the limit of ten per kind are checked.
export async function POST(req: NextRequest, { params }: Ctx) {
  const auth = await workOrderActor();
  if (auth.response) return auth.response;

  let body: HandleUploadBody;
  try { body = (await req.json()) as HandleUploadBody; } catch { return NextResponse.json({ error: "Invalid request body" }, { status: 400 }); }

  try {
    const json = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: (pathname, clientPayload) => attachmentTokenOptions(auth.actor, params.id, pathname, clientPayload),
      onUploadCompleted: async () => {
        // The attachment row is created by POST /api/work-orders/[id]/attachments, which checks everything again
      },
    });
    return NextResponse.json(json);
  } catch (e) {
    return refusalResponse(e, "Could not prepare the upload.");
  }
}

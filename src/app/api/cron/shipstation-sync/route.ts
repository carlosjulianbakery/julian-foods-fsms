import { NextResponse } from "next/server";
import { runShipstationSync } from "@/lib/shipstationSync";
import { cronGate } from "@/lib/cron-auth";
import { oncePerPacificDate } from "@/lib/cron-runs";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request) {
  const denied = cronGate(request);
  if (denied) return denied;

  // The first call of a Pacific date does the sync; a later call of the same date is recorded and skipped
  return oncePerPacificDate(request, "shipstation-sync", async () => {
    const result = await runShipstationSync({ daysBack: 7 });
    return NextResponse.json(result, { status: result.status === "success" ? 200 : 500 });
  });
}

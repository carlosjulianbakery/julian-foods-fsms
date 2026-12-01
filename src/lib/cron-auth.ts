import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

/**
 * The only accepted credential for cron routes: `Authorization: Bearer ${CRON_SECRET}`.
 * Fails closed — with CRON_SECRET unset nothing is authorized. No header shortcuts, no fallback value.
 */
export function isAuthorizedCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Gate for a cron route: the secret, and nothing else. Returns the response to send when the call must
 * not proceed, otherwise null.
 *
 * WHEN a nightly job does its work is no longer decided here by the hour. It is decided by
 * `oncePerPacificDate` (src/lib/cron-runs.ts): the first authorized firing of a Pacific date runs,
 * later ones of the same date are recorded and skipped.
 */
export function cronGate(req: Request): NextResponse | null {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

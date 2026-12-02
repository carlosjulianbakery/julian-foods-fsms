import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getPacificToday } from "@/lib/pacific-time";
import { MANUAL_NOTE_MIN, isManualTask, openStatusForDueDate } from "@/lib/manual-task";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Admin only" }, { status: 403 });
  }

  const instance = await prisma.ruleInstance.findUnique({
    where: { id: params.id },
    include: { rule: { select: { formKey: true } } },
  });
  if (!instance) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // A manual task that a person marked done can be reopened too, with a reason. A task completed by a
  // form submission or by a system-managed feature (CAPA follow-up, work order, quality review) cannot.
  const doneByHand =
    instance.status === "DONE" && isManualTask(instance.rule.formKey) && !instance.completedBySubmissionId;

  if (doneByHand) {
    const body = await req.json().catch(() => ({})) as { reason?: unknown; note?: unknown };
    const given = typeof body.reason === "string" ? body.reason : typeof body.note === "string" ? body.note : "";
    const reason = given.trim();
    if (reason.length < MANUAL_NOTE_MIN) {
      return NextResponse.json({ error: `Reason must be at least ${MANUAL_NOTE_MIN} characters` }, { status: 400 });
    }
    const status = openStatusForDueDate(instance.dueDate.toISOString().slice(0, 10), getPacificToday());
    await prisma.$transaction([
      prisma.ruleInstance.update({
        where: { id: params.id },
        data: { status, doneAt: null, doneById: null, completedLate: false, daysLate: null },
      }),
      prisma.taskInstanceAudit.create({
        data: { instanceId: params.id, action: "reopened", userId: session.user.id, note: reason },
      }),
    ]);
    return NextResponse.json({ id: params.id, status });
  }

  if (!["MISSED", "SKIPPED"].includes(instance.status)) {
    return NextResponse.json(
      { error: `Cannot reopen a task with status ${instance.status}` },
      { status: 400 }
    );
  }

  const today = getPacificToday();
  const dueDateStr = instance.dueDate.toISOString().slice(0, 10);

  let reopenedStatus: "OVERDUE" | "DUE_TODAY" | "UPCOMING";
  if (dueDateStr < today) reopenedStatus = "OVERDUE";
  else if (dueDateStr === today) reopenedStatus = "DUE_TODAY";
  else reopenedStatus = "UPCOMING";

  const body = await req.json().catch(() => ({})) as { note?: string };
  const note = (body.note ?? "").trim() || `Reopened by admin to ${reopenedStatus}`;

  await prisma.$transaction([
    prisma.ruleInstance.update({
      where: { id: params.id },
      data: {
        status: reopenedStatus,
        doneAt: null,
        doneById: null,
        skippedAt: null,
        skippedById: null,
        skipReason: null,
        completedLate: false,
        daysLate: null,
        completedBySubmissionId: null,
        missedReason: null,
        markedMissedById: null,
        markedMissedAt: null,
        // unfreeze owner so the task follows the rule owner again
        ownerUserId: null,
      },
    }),
    prisma.taskInstanceAudit.create({
      data: {
        instanceId: params.id,
        action: "reopened",
        userId: session.user.id,
        note,
      },
    }),
  ]);

  return NextResponse.json({ id: params.id, status: reopenedStatus });
}

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { computeWindowStart, windowOverlapsRange } from "@/lib/window-tasks";
import { doneTaskBelongsInRange, doneWindowCandidatesWhere } from "@/lib/calendar-window";
import { sortTasks } from "@/lib/task-order";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { toPacificDateStr } from "@/lib/pacific-time";
import type { Prisma } from "@/generated/prisma";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const userId = session.user.id;
  const role = (session.user as { role: string }).role;

  const { searchParams } = req.nextUrl;
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const myOnly = searchParams.get("myOnly") === "1";
  // Admin-only filter param — ignored for non-admins
  const reqOwnerId = role === "ADMIN" ? (searchParams.get("ownerId") ?? null) : null;

  if (
    !from || !to ||
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to)
  ) {
    return NextResponse.json({ error: "Invalid from/to parameters" }, { status: 400 });
  }

  // Supervisors always see only their own tasks; admins can toggle
  const enforceOwner = role !== "ADMIN" || myOnly;
  const visibilityFilter: Prisma.RuleInstanceWhereInput = enforceOwner
    ? {
        OR: [
          { ownerUserId: userId },
          { ownerUserId: null, rule: { ownerId: userId } },
        ],
      }
    : {};

  // Supervisors never see SKIPPED; admins see all
  const statusFilter: Prisma.RuleInstanceWhereInput =
    role !== "ADMIN" ? { status: { not: "SKIPPED" } } : {};

  // Admin owner filter — by effective owner (ownerUserId, else rule owner)
  const ownerFilter: Prisma.RuleInstanceWhereInput = reqOwnerId
    ? {
        OR: [
          { ownerUserId: reqOwnerId },
          { ownerUserId: null, rule: { ownerId: reqOwnerId } },
        ],
      }
    : {};

  const include = {
    rule: {
      select: {
        id: true,
        title: true,
        ownerId: true,
        formKey: true,
        facility: { select: { id: true, name: true } },
        owner: { select: { id: true, name: true } },
        windowMode: true,
        windowDaysBefore: true,
        recurrenceUnit: true,
        sortOrder: true,
        createdAt: true,
      },
    },
    doneBy: { select: { id: true, name: true } },
    skippedBy: { select: { id: true, name: true } },
  };
  const orderBy: Prisma.RuleInstanceOrderByWithRelationInput[] = [{ dueDate: "asc" }, { createdAt: "asc" }];

  const [dueInRange, dueLater, doneElsewhere] = await Promise.all([
    prisma.ruleInstance.findMany({
      where: {
        AND: [
          visibilityFilter,
          statusFilter,
          ownerFilter,
          {
            dueDate: {
              gte: new Date(from + "T00:00:00Z"),
              lte: new Date(to + "T23:59:59Z"),
            },
          },
        ],
      },
      include,
      orderBy,
    }),
    // Open window tasks due after the range: kept only if their window reaches into it (band, no chip)
    prisma.ruleInstance.findMany({
      where: {
        AND: [
          visibilityFilter,
          ownerFilter,
          { rule: { windowMode: { not: "NONE" } } },
          { dueDate: { gt: new Date(to + "T23:59:59Z") } },
          { status: { notIn: ["DONE", "SKIPPED", "MISSED"] } },
        ],
      },
      include,
      orderBy,
    }),
    // Done window tasks not due in the range: kept only if their window reaches into it (green line)
    // or they were completed on a day inside it (their chip sits on the completion day)
    prisma.ruleInstance.findMany({
      where: { AND: [visibilityFilter, ownerFilter, doneWindowCandidatesWhere(from, to)] },
      include,
      orderBy,
    }),
  ]);

  const windowStartOf = (inst: (typeof dueInRange)[number]) =>
    computeWindowStart(
      {
        windowMode: inst.rule.windowMode,
        windowDaysBefore: inst.rule.windowDaysBefore,
        recurrenceUnit: inst.rule.recurrenceUnit,
      },
      inst.dueDate.toISOString().slice(0, 10),
      // Read only by the work order rules' mode: their window opens on the day the task was created
      toPacificDateStr(inst.createdAt),
    );

  const instances = [
    ...dueInRange,
    ...dueLater.filter((inst) =>
      windowOverlapsRange(windowStartOf(inst), inst.dueDate.toISOString().slice(0, 10), from, to),
    ),
    ...doneElsewhere.filter((inst) =>
      doneTaskBelongsInRange(
        { status: inst.status, dueDate: inst.dueDate.toISOString().slice(0, 10), windowStart: windowStartOf(inst), doneAt: inst.doneAt?.toISOString() ?? null },
        from,
        to,
      ),
    ),
  ];

  return NextResponse.json(
    sortTasks(instances.map((inst) => ({
      id: inst.id,
      ruleTitle: inst.rule.title,
      facilityId: inst.rule.facility.id,
      facilityName: inst.rule.facility.name,
      ownerId: inst.rule.ownerId,
      ownerUserId: inst.ownerUserId ?? null,
      ownerName: inst.rule.owner.name ?? "",
      formKey: inst.rule.formKey,
      label: inst.label,
      dueDate: inst.dueDate.toISOString().slice(0, 10),
      status: inst.status as string,
      source: inst.source,
      needsAdminReview: inst.needsAdminReview,
      reviewReason: inst.reviewReason,
      doneByName: inst.doneBy?.name ?? null,
      doneAt: inst.doneAt?.toISOString() ?? null,
      completedLate: inst.completedLate,
      daysLate: inst.daysLate,
      missedReason: inst.missedReason,
      skipReason: inst.skipReason ?? null,
      skippedByName: inst.skippedBy?.name ?? null,
      skippedAt: inst.skippedAt?.toISOString() ?? null,
      windowStart: windowStartOf(inst),
      progress: null,
      ruleId: inst.rule.id,
      ruleSortOrder: inst.rule.sortOrder,
      ruleCreatedAt: inst.rule.createdAt.toISOString(),
      sortKey: inst.sortKey,
      createdAt: inst.createdAt.toISOString(),
    })))
  );
}

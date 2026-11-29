import { NextResponse } from "next/server";
import { AssignmentStatus, EvidenceRole, Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/prisma";
import { CREW_ACTIVE_STATUSES } from "@/lib/crew/server";

export const dynamic = "force-dynamic";

interface RouteGeomJson {
  status?: string;
  personnelId?: string;
  stopIssueIds?: string[];
  plan?: {
    stops?: Array<{
      id: string;
      sequence: number;
      arriveAt: string | null;
      leaveAt: string | null;
    }>;
  };
}

export async function GET(req: Request) {
  const auth = await withAuth([Role.FIELD, Role.AUTHORITY]);
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const requestedPersonnelId = searchParams.get("personnelId");

  const personnel =
    auth.user.role === Role.FIELD
      ? await prisma.personnel.findUnique({
          where: { userId: auth.user.id },
          select: { id: true, name: true, role: true, active: true },
        })
      : requestedPersonnelId
        ? await prisma.personnel.findUnique({
            where: { id: requestedPersonnelId },
            select: { id: true, name: true, role: true, active: true },
          })
        : null;

  if (auth.user.role === Role.FIELD && (!personnel || !personnel.active)) {
    return apiError(403, "CREW_INACTIVE", "Active field personnel record not found");
  }

  if (!personnel) {
    return NextResponse.json({ personnel: null, jobs: [] });
  }

  // Latest confirmed dispatch route for this personnel
  const recentRoutes = await prisma.savedRoute.findMany({
    orderBy: { createdAt: "desc" },
    take: 25,
  });

  const matchingRoute = recentRoutes.find((r) => {
    const g = r.geomJson as RouteGeomJson | null;
    return g?.status === "CONFIRMED_DISPATCH" && g?.personnelId === personnel.id;
  });

  const routeGeom = (matchingRoute?.geomJson as RouteGeomJson | null) ?? null;
  const stopOrder = new Map<string, number>();
  const plannedArriveMap = new Map<string, string | null>();
  (routeGeom?.stopIssueIds ?? []).forEach((id, idx) => stopOrder.set(id, idx));
  (routeGeom?.plan?.stops ?? []).forEach((s) => plannedArriveMap.set(s.id, s.arriveAt));

  const assignments = await prisma.assignment.findMany({
    where: {
      personnelId: personnel.id,
      status: { in: [AssignmentStatus.PENDING, AssignmentStatus.IN_PROGRESS] },
      issue: { status: { in: CREW_ACTIVE_STATUSES } },
    },
    include: {
      issue: {
        include: {
          reports: {
            where: { role: EvidenceRole.REPORT },
            orderBy: { createdAt: "asc" },
            take: 1,
            select: { photoUrl: true },
          },
          actions: {
            where: { action: { in: ["CREW_ARRIVED", "CREW_BLOCKED", "START_WORK"] } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
    orderBy: [{ issue: { priority: "desc" } }, { createdAt: "asc" }],
  });

  // Resolve ward names cleanly
  const wardIds = Array.from(
    new Set(assignments.map((a) => a.issue.wardId).filter((w): w is string => Boolean(w)))
  );
  const wards = wardIds.length
    ? await prisma.ward.findMany({
        where: { id: { in: wardIds } },
        select: { id: true, name: true },
      })
    : [];
  const wardNameById = new Map(wards.map((w) => [w.id, w.name]));

  const sorted = [...assignments].sort((a, b) => {
    const idxA = stopOrder.get(a.issueId);
    const idxB = stopOrder.get(b.issueId);
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
    if (idxA !== undefined) return -1;
    if (idxB !== undefined) return 1;
    return b.issue.priority - a.issue.priority;
  });

  const jobs = sorted.map((a, index) => {
    const arrival = a.issue.actions.find(
      (act) => act.action === "CREW_ARRIVED" && act.createdAt >= a.createdAt
    );
    const blocked = a.issue.actions.find(
      (act) => act.action === "CREW_BLOCKED" && act.createdAt >= a.createdAt
    );

    return {
      assignmentId: a.id,
      assignmentStatus: a.status,
      dispatchSequence: stopOrder.has(a.issueId) ? (stopOrder.get(a.issueId)! + 1) : index + 1,
      plannedArriveAt: plannedArriveMap.get(a.issueId) ?? null,
      issueId: a.issue.id,
      category: a.issue.category,
      status: a.issue.status,
      lat: a.issue.lat,
      lng: a.issue.lng,
      address: a.issue.address,
      wardName: a.issue.wardId ? wardNameById.get(a.issue.wardId) ?? null : null,
      priority: a.issue.priority,
      band: a.issue.bandOverride || a.issue.band,
      slaDueAt: a.issue.slaDueAt.toISOString(),
      slaBreached: a.issue.slaBreached,
      citizenPhotoUrl: a.issue.reports[0]?.photoUrl ?? null,
      arrivedAt: arrival ? arrival.createdAt.toISOString() : null,
      blockedReason: blocked?.note ?? null,
    };
  });

  return NextResponse.json(
    { personnel, jobs },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}

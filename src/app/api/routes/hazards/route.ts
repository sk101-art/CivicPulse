import { isRoadClosure } from "@/lib/routing/safeRoute";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { withAuth } from "@/lib/api/auth";
import { ACTIVE_CONFIRMED_STATUSES } from "@/lib/issues/visibility";

export const dynamic = "force-dynamic";

/** Enough for a city pilot; the route planner draws every confirmed active hazard. */
const MAX_HAZARDS = 1000;

/**
 * GET /api/routes/hazards
 *
 * The confirmed, still-open issues the safe-route planner draws and counts. This is the same set
 * POST /api/routes/safe uses to score and avoid routes, so what a user sees on the planner matches
 * what the router acted on. Unconfirmed reports never appear here, whoever asks.
 */
export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const issues = await prisma.issue.findMany({
    where: { status: { in: ACTIVE_CONFIRMED_STATUSES } },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    take: MAX_HAZARDS,
    select: {
      id: true,
      category: true,
      status: true,
      lat: true,
      lng: true,
      address: true,
      priority: true,
      band: true,
      bandOverride: true,
      blockedShare: true,
      createdAt: true,
      segment: { select: { name: true } },
    },
  });

  return NextResponse.json({
    hazards: issues.map((i) => ({
      id: i.id,
      category: i.category,
      status: i.status,
      latitude: i.lat,
      longitude: i.lng,
      address: i.address,
      priority: i.priority,
      band: i.bandOverride ?? i.band,
      blockedShare: i.blockedShare,
      closure: isRoadClosure(i.category, i.blockedShare),
      createdAt: i.createdAt.toISOString(),
      title: i.segment?.name
        ? `${i.category.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} on ${i.segment.name}`
        : undefined,
    })),
    truncated: issues.length === MAX_HAZARDS,
  });
}

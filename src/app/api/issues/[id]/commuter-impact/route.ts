import { NextRequest, NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { getCommuterImpact } from "@/lib/routing/impact";

/**
 * GET /api/issues/:id/commuter-impact — what this hazard cost commuters in the last 7 days:
 * trips the safe-route planner sent around it, minutes that added, and trips that still had to
 * pass it. Aggregates only (no user or trip data). Desk staff only.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await withAuth(Role.AUTHORITY);
  if (auth.error) return auth.error;
  const { id } = await params;
  try {
    const impact = (await getCommuterImpact([id], 7)).get(id) ?? { tripsRerouted: 0, minutesAdded: 0, tripsPassed: 0 };
    return NextResponse.json({ issueId: id, days: 7, ...impact });
  } catch {
    return NextResponse.json({ issueId: id, days: 7, tripsRerouted: 0, minutesAdded: 0, tripsPassed: 0, unavailable: true });
  }
}

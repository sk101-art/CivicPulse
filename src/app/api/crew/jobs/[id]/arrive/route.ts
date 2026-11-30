import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { z } from "zod";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { parseJson } from "@/lib/api/validate";
import { prisma } from "@/lib/prisma";
import { checkCrewArrival } from "@/lib/crew/arrival";
import { loadCrewJobContext } from "@/lib/crew/server";
import { InvalidStateTransitionError, transition } from "@/lib/issues/stateMachine";
import { emitIssueEvent } from "@/lib/notifications/emit";

export const dynamic = "force-dynamic";

const arriveSchema = z.object({
  lat: z.number().finite(),
  lng: z.number().finite(),
  accuracy: z.number().finite().nonnegative(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth(Role.FIELD);
  if (auth.error) return auth.error;

  const parsed = await parseJson(req, arriveSchema);
  if (parsed.error) return parsed.error;

  const { id } = await params;
  const ctx = await loadCrewJobContext(id, auth.user.id);
  if (ctx.error) return ctx.error;

  const check = checkCrewArrival({
    issueLat: ctx.issue.lat,
    issueLng: ctx.issue.lng,
    crewLat: parsed.data.lat,
    crewLng: parsed.data.lng,
    accuracyM: parsed.data.accuracy,
  });

  if (!check.ok) {
    return apiError(400, "CREW_OUT_OF_RANGE", check.reason);
  }

  // Idempotent arrival per assignment
  if (ctx.arrivalAction) {
    return NextResponse.json({
      ok: true,
      idempotent: true,
      arrivedAt: ctx.arrivalAction.createdAt.toISOString(),
      distanceM: check.distanceM,
      accuracyM: check.accuracyM,
    });
  }

  let result;
  try {
    result = transition(
      ctx.issue,
      "CREW_ARRIVED",
      { id: auth.user.id, role: "FIELD" },
      { note: `Crew arrived on site (${check.distanceM} m, ±${check.accuracyM} m)` }
    );
  } catch (err) {
    if (err instanceof InvalidStateTransitionError) {
      return apiError(400, "INVALID_STATE_TRANSITION", err.message);
    }
    throw err;
  }

  const log = await prisma.$transaction(async (tx) => {
    const created = await tx.actionLog.create({ data: result.actionLogData });
    await emitIssueEvent(tx, {
      issueId: ctx.issue.id,
      kind: "CREW_ARRIVED",
      category: ctx.issue.category,
    });
    return created;
  });

  return NextResponse.json({
    ok: true,
    idempotent: false,
    arrivedAt: log.createdAt.toISOString(),
    distanceM: check.distanceM,
    accuracyM: check.accuracyM,
  });
}

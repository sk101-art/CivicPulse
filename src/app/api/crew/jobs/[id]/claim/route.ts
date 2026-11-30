import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { AssignmentStatus, EvidenceRole, Role, Status } from "@prisma/client";
import { z } from "zod";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { parseJson } from "@/lib/api/validate";
import { prisma } from "@/lib/prisma";
import { checkCrewArrival } from "@/lib/crew/arrival";
import { loadCrewJobContext } from "@/lib/crew/server";
import { verifyEvidence } from "@/lib/evidence/verify";
import { type EvidencePayload } from "@/lib/evidence/sign";
import { uploadEvidencePhoto } from "@/lib/external/storage";
import { InvalidStateTransitionError, transition } from "@/lib/issues/stateMachine";
import { emitIssueEvent } from "@/lib/notifications/emit";

export const dynamic = "force-dynamic";

const claimSchema = z.object({
  note: z.string().trim().max(500).optional(),
  evidence: z.object({
    photoBase64: z.string().min(1),
    mimeType: z.string().default("image/jpeg"),
    signature: z.string().min(1),
    payload: z.object({
      lat: z.number().finite(),
      lng: z.number().finite(),
      accuracy: z.number().finite().nonnegative(),
      capturedAt: z.string().min(1),
      nonce: z.string().min(1),
      photoHash: z.string().min(1),
      role: z.literal("CLAIM_FIX"),
    }),
  }),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth(Role.FIELD);
  if (auth.error) return auth.error;

  const parsed = await parseJson(req, claimSchema);
  if (parsed.error) return parsed.error;

  const { id } = await params;
  const ctx = await loadCrewJobContext(id, auth.user.id);
  if (ctx.error) return ctx.error;

  if (ctx.issue.status !== Status.IN_PROGRESS) {
    return apiError(409, "WORK_NOT_STARTED", "Start work before claiming a repair.");
  }

  if (!ctx.arrivalAction) {
    return apiError(409, "ARRIVAL_REQUIRED", "Arrival check-in is required before claiming fixed.");
  }

  const ev = parsed.data.evidence;
  const payload = ev.payload as EvidencePayload;

  // Must be captured after arrival
  const capturedDate = new Date(payload.capturedAt);
  if (Number.isNaN(capturedDate.getTime()) || capturedDate < ctx.arrivalAction.createdAt) {
    return apiError(400, "CAPTURED_BEFORE_ARRIVAL", "After-photo must be captured after crew arrival.");
  }

  // Server-side 75m / 50m accuracy check
  const gpsCheck = checkCrewArrival({
    issueLat: ctx.issue.lat,
    issueLng: ctx.issue.lng,
    crewLat: payload.lat,
    crewLng: payload.lng,
    accuracyM: payload.accuracy,
  });
  if (!gpsCheck.ok) {
    return apiError(400, "CREW_OUT_OF_RANGE", gpsCheck.reason);
  }

  // Dry-run state machine before signature / upload
  try {
    transition(
      ctx.issue,
      "CLAIM_FIX",
      { id: auth.user.id, role: "FIELD" },
      {
        note: parsed.data.note,
        evidence: { role: "CLAIM_FIX", distanceM: gpsCheck.distanceM },
      }
    );
  } catch (err) {
    if (err instanceof InvalidStateTransitionError) {
      return apiError(400, "INVALID_STATE_TRANSITION", err.message);
    }
    throw err;
  }

  const photoBuffer = Buffer.from(ev.photoBase64, "base64");
  const verifyResult = await verifyEvidence(
    auth.user.id,
    payload,
    ev.signature,
    photoBuffer,
    "CLAIM_FIX"
  );
  if (!verifyResult.valid) {
    return apiError(400, "EVIDENCE_VERIFICATION_FAILED", verifyResult.reason || "Invalid evidence signature");
  }

  const uploaded = await uploadEvidencePhoto({
    issueId: ctx.issue.id,
    reportId: crypto.randomUUID(),
    buffer: photoBuffer,
    mimeType: ev.mimeType,
  });

  const now = new Date();
  const warrantyUntil = new Date(now.getTime() + 365 * 24 * 3600 * 1000);

  const result = transition(
    ctx.issue,
    "CLAIM_FIX",
    { id: auth.user.id, role: "FIELD" },
    {
      note: parsed.data.note,
      evidence: { role: "CLAIM_FIX", distanceM: gpsCheck.distanceM },
    }
  );

  await prisma.$transaction(async (tx) => {
    const claimReport = await tx.report.create({
      data: {
        issueId: ctx.issue.id,
        userId: auth.user.id,
        role: EvidenceRole.CLAIM_FIX,
        photoUrl: uploaded.url,
        photoSha256: uploaded.photoSha256,
        signature: ev.signature,
        nonce: payload.nonce,
        lat: payload.lat,
        lng: payload.lng,
        gpsAccuracyM: payload.accuracy,
        capturedAt: capturedDate,
        note: parsed.data.note,
      },
    });

    await tx.issue.update({
      where: { id: ctx.issue.id },
      data: {
        ...result.issueUpdateData,
        repairClaimedAt: now,
        warrantyUntil: ctx.issue.warrantyUntil ?? warrantyUntil,
      },
    });

    await tx.actionLog.create({
      data: {
        ...result.actionLogData,
        reportId: claimReport.id,
      },
    });

    await tx.assignment.update({
      where: { id: ctx.activeAssignment.id },
      data: { status: AssignmentStatus.COMPLETED, completedAt: now },
    });

    await emitIssueEvent(tx, {
      issueId: ctx.issue.id,
      kind: "CLAIMED_FIXED",
      category: ctx.issue.category,
      now,
    });
  });

  return NextResponse.json({
    ok: true,
    status: result.toStatus,
    photoUrl: uploaded.url,
  });
}

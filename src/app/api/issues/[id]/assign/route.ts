import { withAuth } from "@/lib/api/auth";
import { parseJson } from "@/lib/api/validate";
import { apiError, formatSafeApiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";
import { NextResponse } from "next/server";
import { AssignmentStatus, Role, Status } from "@prisma/client";
import { z } from "zod";
import { TEXT_LIMITS } from "@/lib/validation/limits";

export const dynamic = "force-dynamic";

const assignSchema = z.object({
  personnelId: z.string().min(1, "Personnel ID is required"),
  note: z.string().max(TEXT_LIMITS.actionNote).optional(),
});

/**
 * POST /api/issues/[id]/assign
 * Assigns a field personnel member to an issue, recording an Assignment row
 * and an immutable ActionLog entry.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const { id } = await params;
    const parsed = await parseJson(req, assignSchema);
    if (parsed.error) return parsed.error;

    const { personnelId, note } = parsed.data;

    const [issue, personnel] = await Promise.all([
      prisma.issue.findUnique({ where: { id } }),
      prisma.personnel.findUnique({ where: { id: personnelId } }),
    ]);

    if (!issue) {
      return apiError(404, "NOT_FOUND", `Issue with ID ${id} not found`);
    }
    if (!personnel || !personnel.active) {
      return apiError(400, "INVALID_PERSONNEL", "Selected field personnel is unavailable or inactive");
    }

    // Review gate: field work starts only after the desk confirms the report is a real issue.
    if (issue.status === Status.OPEN) {
      return apiError(409, "NOT_CONFIRMED", "Confirm this report as a real issue before assigning field personnel.");
    }
    if (issue.status === Status.REJECTED) {
      return apiError(409, "REJECTED", "This report was rejected. Reopen it before assigning field personnel.");
    }

    const result = await prisma.$transaction(async (tx) => {
      // Preserve prior assignments by marking open PENDING/IN_PROGRESS ones as COMPLETED
      await tx.assignment.updateMany({
        where: {
          issueId: id,
          status: { in: [AssignmentStatus.PENDING, AssignmentStatus.IN_PROGRESS] },
        },
        data: { status: AssignmentStatus.COMPLETED },
      });

      const assignment = await tx.assignment.create({
        data: {
          issueId: id,
          personnelId: personnel.id,
          status: AssignmentStatus.PENDING,
        },
        include: { personnel: true },
      });

      // A CONFIRMED issue advances to ASSIGNED; issues already in work keep their status.
      const shouldAdvanceStatus = issue.status === Status.CONFIRMED;
      const nextStatus = shouldAdvanceStatus ? Status.ASSIGNED : issue.status;

      const updatedIssue = await tx.issue.update({
        where: { id },
        data: {
          ...(shouldAdvanceStatus ? { status: Status.ASSIGNED } : {}),
        },
        include: {
          agency: { select: { id: true, code: true, name: true, slaHours: true } },
          assignments: {
            take: 1,
            orderBy: { createdAt: "desc" },
            include: { personnel: true },
          },
          _count: { select: { reports: true, comments: true } },
          reports: {
            take: 5,
            orderBy: { createdAt: "desc" },
            select: { id: true, role: true, photoUrl: true, photoSha256: true, gpsAccuracyM: true, capturedAt: true, createdAt: true },
          },
        },
      });

      await tx.actionLog.create({
        data: {
          issueId: id,
          actorId: auth.user.id,
          action: "ASSIGN_PERSONNEL",
          fromStatus: issue.status,
          toStatus: nextStatus,
          note: note?.trim()
            ? `Assigned to ${personnel.name} (${personnel.role}): ${note.trim()}`
            : `Assigned to field personnel ${personnel.name} (${personnel.role})`,
        },
      });

      return { assignment, issue: updatedIssue };
    });

    return NextResponse.json({
      success: true,
      assignment: result.assignment,
      issue: result.issue,
    });
  } catch (error) {
    console.error("POST /api/issues/[id]/assign failed:", error);
    const safe = formatSafeApiError(error);
    return apiError(safe.status, safe.code, safe.message);
  }
}

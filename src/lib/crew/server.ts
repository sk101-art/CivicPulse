import { AssignmentStatus, Status } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apiError } from "@/lib/api/errors";

export const CREW_ACTIVE_STATUSES: Status[] = [
  Status.ASSIGNED,
  Status.IN_PROGRESS,
  Status.DISPUTED,
  Status.REOPENED_IN_WARRANTY,
];

export async function loadCrewJobContext(issueId: string, userId: string) {
  const personnel = await prisma.personnel.findUnique({
    where: { userId },
    select: { id: true, name: true, role: true, active: true },
  });

  if (!personnel || !personnel.active) {
    return {
      error: apiError(403, "CREW_INACTIVE", "Active field personnel record not found for this user"),
    };
  }

  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      assignments: {
        where: {
          personnelId: personnel.id,
          status: { in: [AssignmentStatus.PENDING, AssignmentStatus.IN_PROGRESS] },
        },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
      actions: {
        where: {
          action: { in: ["ASSIGN_PERSONNEL", "CREW_ARRIVED", "CREW_BLOCKED", "START_WORK"] },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!issue) {
    return { error: apiError(404, "NOT_FOUND", "Issue not found") };
  }

  const activeAssignment = issue.assignments[0] ?? null;
  if (!activeAssignment) {
    return {
      error: apiError(403, "NOT_ASSIGNED", "This issue is not assigned to your crew"),
    };
  }

  // Arrival / blocked since the latest assignment
  const latestAssignAt = activeAssignment.createdAt;
  const arrivalAction = issue.actions.find(
    (a) => a.action === "CREW_ARRIVED" && a.createdAt >= latestAssignAt
  );
  const blockedAction = issue.actions.find(
    (a) => a.action === "CREW_BLOCKED" && a.createdAt >= latestAssignAt
  );

  return {
    error: null,
    personnel,
    issue,
    activeAssignment,
    arrivalAction: arrivalAction ?? null,
    blockedAction: blockedAction ?? null,
  };
}

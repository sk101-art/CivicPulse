import { NextResponse } from "next/server";
import { AssignmentStatus, Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/prisma";
import { loadCrewJobContext } from "@/lib/crew/server";
import { InvalidStateTransitionError, transition } from "@/lib/issues/stateMachine";
import { emitIssueEvent } from "@/lib/notifications/emit";

export const dynamic = "force-dynamic";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth(Role.FIELD);
  if (auth.error) return auth.error;

  const { id } = await params;
  const ctx = await loadCrewJobContext(id, auth.user.id);
  if (ctx.error) return ctx.error;

  if (!ctx.arrivalAction) {
    return apiError(409, "ARRIVAL_REQUIRED", "Check in on site ('I am here') before starting work.");
  }

  let result;
  try {
    result = transition(
      ctx.issue,
      "START_WORK",
      { id: auth.user.id, role: "FIELD" },
      { note: "Field crew started work on site" }
    );
  } catch (err) {
    if (err instanceof InvalidStateTransitionError) {
      return apiError(400, "INVALID_STATE_TRANSITION", err.message);
    }
    throw err;
  }

  await prisma.$transaction(async (tx) => {
    await tx.issue.update({
      where: { id: ctx.issue.id },
      data: result.issueUpdateData,
    });
    await tx.actionLog.create({ data: result.actionLogData });
    await tx.assignment.update({
      where: { id: ctx.activeAssignment.id },
      data: { status: AssignmentStatus.IN_PROGRESS },
    });
    await emitIssueEvent(tx, {
      issueId: ctx.issue.id,
      kind: "IN_PROGRESS",
      category: ctx.issue.category,
    });
  });

  return NextResponse.json({
    ok: true,
    status: result.toStatus,
  });
}

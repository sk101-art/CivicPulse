import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { z } from "zod";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { parseJson } from "@/lib/api/validate";
import { prisma } from "@/lib/prisma";
import { loadCrewJobContext } from "@/lib/crew/server";
import { InvalidStateTransitionError, transition } from "@/lib/issues/stateMachine";
import { emitIssueEvent } from "@/lib/notifications/emit";
import { CREW_BLOCKED_REASONS } from "../../../../../../../config/crew";

export const dynamic = "force-dynamic";

const reasonCodes = CREW_BLOCKED_REASONS.map((r) => r.code) as [string, ...string[]];

const blockedSchema = z.object({
  reason: z.enum(reasonCodes),
  note: z.string().trim().max(400).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth(Role.FIELD);
  if (auth.error) return auth.error;

  const parsed = await parseJson(req, blockedSchema);
  if (parsed.error) return parsed.error;

  const { id } = await params;
  const ctx = await loadCrewJobContext(id, auth.user.id);
  if (ctx.error) return ctx.error;

  const reasonLabel =
    CREW_BLOCKED_REASONS.find((r) => r.code === parsed.data.reason)?.label ?? parsed.data.reason;
  const fullNote = parsed.data.note
    ? `${reasonLabel}: ${parsed.data.note}`
    : reasonLabel;

  let result;
  try {
    result = transition(
      ctx.issue,
      "CREW_BLOCKED",
      { id: auth.user.id, role: "FIELD" },
      { note: fullNote }
    );
  } catch (err) {
    if (err instanceof InvalidStateTransitionError) {
      return apiError(400, "INVALID_STATE_TRANSITION", err.message);
    }
    throw err;
  }

  await prisma.$transaction(async (tx) => {
    await tx.actionLog.create({ data: result.actionLogData });
    await emitIssueEvent(tx, {
      issueId: ctx.issue.id,
      kind: "CREW_BLOCKED",
      category: ctx.issue.category,
      reason: fullNote,
    });
  });

  return NextResponse.json({
    ok: true,
    blockedReason: fullNote,
  });
}

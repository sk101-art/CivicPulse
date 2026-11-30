import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { acknowledgeEscalation } from "@/lib/escalation/service";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as { note?: string };
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (!note) {
      return apiError(400, "INVALID_INPUT", "Acknowledgement note is required.");
    }

    const escalation = await acknowledgeEscalation({
      escalationId: id,
      actorId: auth.user.id,
      note,
    });

    return NextResponse.json({ escalation }, { status: 200 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to acknowledge escalation";
    if (msg === "Escalation not found.") {
      return apiError(404, "NOT_FOUND", msg);
    }
    return apiError(500, "INTERNAL_ERROR", msg);
  }
}

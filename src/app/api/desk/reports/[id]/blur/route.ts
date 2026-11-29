import { NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";
import { z } from "zod";

const blurSchema = z.object({
  regions: z.array(
    z.object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      width: z.number().min(0.01).max(1),
      height: z.number().min(0.01).max(1),
    })
  ),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth(Role.AUTHORITY);
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = blurSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(400, "INVALID_INPUT", "Invalid blur regions payload.");
  }

  const report = await prisma.report.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!report) {
    return apiError(404, "NOT_FOUND", "Report not found.");
  }

  const updated = await prisma.report.update({
    where: { id },
    data: {
      blurRegions: parsed.data.regions,
      blurredAt: null, // Mark for re-processing by blur job
    },
    select: { id: true, blurRegions: true, blurredAt: true },
  });

  return NextResponse.json({ report: updated }, { status: 200 });
}

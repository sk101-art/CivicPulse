import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";

export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const userId = auth.user.id;

  try {
    const [user, reports, votes, notifications, notificationPreference] =
      await Promise.all([
        prisma.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            consentVersion: true,
            consentAcceptedAt: true,
            createdAt: true,
          },
        }),
        prisma.report.findMany({
          where: { userId },
          select: {
            id: true,
            issueId: true,
            role: true,
            photoSha256: true,
            capturedAt: true,
            note: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.auditVote.findMany({
          where: { userId },
          select: {
            id: true,
            taskId: true,
            observed: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
        prisma.notification.findMany({
          where: { userId },
          select: {
            id: true,
            issueId: true,
            kind: true,
            title: true,
            createdAt: true,
            readAt: true,
          },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        prisma.notificationPreference.findUnique({
          where: { userId },
          select: {
            webPush: true,
            email: true,
            whatsapp: true,
            whatsappNumber: true,
            language: true,
            quietHours: true,
            updatedAt: true,
          },
        }),
      ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      user,
      reports,
      auditVotes: votes,
      notifications,
      notificationPreference,
    };

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="civicpulse-my-data-${userId}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error: unknown) {
    console.error("Failed to export user data:", error);
    return apiError(500, "INTERNAL_ERROR", "Failed to export account data");
  }
}

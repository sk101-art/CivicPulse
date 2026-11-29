import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";

export async function POST(req: Request) {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const body = (await req.json().catch(() => ({}))) as { password?: string };
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    return apiError(400, "INVALID_INPUT", "Password confirmation is required.");
  }

  const user = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { id: true, passwordHash: true, deletedAt: true },
  });
  if (!user || user.deletedAt) {
    return apiError(404, "NOT_FOUND", "Account not found.");
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    return apiError(403, "INVALID_PASSWORD", "Incorrect password.");
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    // Delete personal push subscriptions, preferences, notifications, and revoke device keys.
    await tx.pushSubscription.deleteMany({ where: { userId: user.id } });
    await tx.notificationPreference.deleteMany({ where: { userId: user.id } });
    await tx.notification.deleteMany({ where: { userId: user.id } });
    await tx.deviceKey.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });

    // Anonymise user record while keeping Report/Issue rows intact so public history stays intact.
    await tx.user.update({
      where: { id: user.id },
      data: {
        name: "Deleted Citizen",
        email: `deleted-${user.id}@deleted.civicpulse.local`,
        passwordHash: "DELETED",
        isActive: false,
        deletedAt: now,
        consentVersion: null,
        consentAcceptedAt: null,
      },
    });
  });

  return NextResponse.json(
    { deleted: true, deletedAt: now.toISOString() },
    { status: 200 }
  );
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyUnsubscribeToken } from "@/lib/external/email";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const uid = searchParams.get("uid") || "";
  const token = searchParams.get("token") || "";

  if (!uid || !token || !verifyUnsubscribeToken(uid, token)) {
    return new NextResponse("Invalid or expired unsubscribe link.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  await prisma.notificationPreference.upsert({
    where: { userId: uid },
    update: { email: false },
    create: { userId: uid, email: false },
  });

  return new NextResponse(
    "You have been unsubscribed from CivicPulse email notifications. In-app and web push preferences are unchanged.",
    {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    }
  );
}

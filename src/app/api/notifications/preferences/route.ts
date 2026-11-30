import { NextResponse } from "next/server";
import { DeliveryStatus, NotificationChannel } from "@prisma/client";
import { z } from "zod";
import { withAuth } from "@/lib/api/auth";
import { parseJson } from "@/lib/api/validate";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const WHATSAPP_CONSENT_VERSION = "2026-11-29-v1";

const updatePrefSchema = z.object({
  webPush: z.boolean().optional(),
  email: z.boolean().optional(),
  whatsapp: z.boolean().optional(),
  whatsappNumber: z.string().trim().max(32).nullable().optional(),
  whatsappConsentAccepted: z.boolean().optional(),
  language: z.enum(["en", "kn"]).optional(),
  quietHours: z.boolean().optional(),
});

export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const pref = await prisma.notificationPreference.findUnique({
    where: { userId: auth.user.id },
  });

  return NextResponse.json({
    preferences: pref ?? {
      userId: auth.user.id,
      webPush: true,
      email: false,
      whatsapp: false,
      whatsappNumber: null,
      whatsappConsentAt: null,
      whatsappConsentVersion: null,
      language: "en",
      quietHours: true,
    },
  });
}

export async function PUT(req: Request) {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const parsed = await parseJson(req, updatePrefSchema);
  if (parsed.error) return parsed.error;

  const data = parsed.data;
  if (data.whatsapp && (!data.whatsappNumber || !data.whatsappConsentAccepted)) {
    return NextResponse.json(
      { error: "WhatsApp opt-in requires a phone number and explicit consent." },
      { status: 400 }
    );
  }

  const now = new Date();
  const updated = await prisma.notificationPreference.upsert({
    where: { userId: auth.user.id },
    update: {
      ...(data.webPush !== undefined ? { webPush: data.webPush } : {}),
      ...(data.email !== undefined ? { email: data.email } : {}),
      ...(data.whatsapp !== undefined ? { whatsapp: data.whatsapp } : {}),
      ...(data.whatsappNumber !== undefined ? { whatsappNumber: data.whatsappNumber } : {}),
      ...(data.whatsapp && data.whatsappConsentAccepted
        ? { whatsappConsentAt: now, whatsappConsentVersion: WHATSAPP_CONSENT_VERSION }
        : {}),
      ...(data.language !== undefined ? { language: data.language } : {}),
      ...(data.quietHours !== undefined ? { quietHours: data.quietHours } : {}),
    },
    create: {
      userId: auth.user.id,
      webPush: data.webPush ?? true,
      email: data.email ?? false,
      whatsapp: data.whatsapp ?? false,
      whatsappNumber: data.whatsappNumber ?? null,
      whatsappConsentAt: data.whatsapp && data.whatsappConsentAccepted ? now : null,
      whatsappConsentVersion: data.whatsapp && data.whatsappConsentAccepted ? WHATSAPP_CONSENT_VERSION : null,
      language: data.language ?? "en",
      quietHours: data.quietHours ?? true,
    },
  });

  return NextResponse.json({ preferences: updated });
}

export async function POST() {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const pref = await prisma.notificationPreference.findUnique({
    where: { userId: auth.user.id },
  });

  const now = new Date();
  const deliveries: Array<{
    channel: NotificationChannel;
    status: DeliveryStatus;
    attempts?: number;
    sentAt?: Date;
  }> = [
    { channel: NotificationChannel.IN_APP, status: DeliveryStatus.SENT, attempts: 1, sentAt: now },
    { channel: NotificationChannel.WEB_PUSH, status: DeliveryStatus.PENDING },
  ];

  if (pref?.email) {
    deliveries.push({ channel: NotificationChannel.EMAIL, status: DeliveryStatus.PENDING });
  }
  if (pref?.whatsapp && pref.whatsappNumber) {
    deliveries.push({ channel: NotificationChannel.WHATSAPP, status: DeliveryStatus.PENDING });
  }

  const notification = await prisma.notification.create({
    data: {
      userId: auth.user.id,
      kind: "TEST_NOTIFICATION",
      title: "CivicPulse test notification",
      body: "Your notification preferences are working.",
      link: "/account/notifications",
      createdAt: now,
      deliveries: { create: deliveries },
    },
  });

  return NextResponse.json({ sent: true, notificationId: notification.id }, { status: 201 });
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api/auth";
import { parseJson } from "@/lib/api/validate";
import { prisma } from "@/lib/prisma";
import { isWebPushConfigured } from "@/lib/external/webpush";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export async function GET() {
  const auth = await withAuth();
  if (auth.error) return auth.error;
  const count = await prisma.pushSubscription.count({ where: { userId: auth.user.id } });
  return NextResponse.json({
    configured: isWebPushConfigured(),
    publicKey: env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null,
    subscriptionCount: count,
  });
}

export async function POST(req: Request) {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const parsed = await parseJson(req, subscribeSchema);
  if (parsed.error) return parsed.error;

  await prisma.pushSubscription.upsert({
    where: { endpoint: parsed.data.endpoint },
    update: { userId: auth.user.id, keys: parsed.data.keys },
    create: {
      userId: auth.user.id,
      endpoint: parsed.data.endpoint,
      keys: parsed.data.keys,
    },
  });

  await prisma.notificationPreference.upsert({
    where: { userId: auth.user.id },
    update: { webPush: true },
    create: { userId: auth.user.id, webPush: true },
  });

  return NextResponse.json({ subscribed: true }, { status: 201 });
}

const unsubscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
});

export async function DELETE(req: Request) {
  const auth = await withAuth();
  if (auth.error) return auth.error;

  const parsed = await parseJson(req, unsubscribeSchema);
  if (parsed.error) return parsed.error;

  await prisma.pushSubscription.deleteMany({
    where: { userId: auth.user.id, endpoint: parsed.data.endpoint },
  });

  return NextResponse.json({ unsubscribed: true });
}

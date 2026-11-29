import "server-only";
import { DeliveryStatus, NotificationChannel } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { env, isConfigured } from "@/lib/env";
import {
  isWebPushConfigured,
  sendWebPushNotification,
} from "@/lib/external/webpush";
import { EMAIL_DAILY_CAP, sendResendEmail } from "@/lib/external/email";
import {
  isWhatsAppActive,
  sendWhatsAppTemplate,
} from "@/lib/external/whatsapp";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 100;

export function getIstHour(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours();
}

export function isQuietHoursIST(now: Date = new Date()): boolean {
  const hour = getIstHour(now);
  return hour >= 21 || hour < 8;
}

export function startOfDayIST(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const utcMidnightOfIstDay = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate(),
    0,
    0,
    0,
    0
  );
  return new Date(utcMidnightOfIstDay - IST_OFFSET_MS);
}

const EXEMPT_FROM_QUIET_HOURS = new Set<string>([
  "CREW_ASSIGNED",
  "SLA_BREACHED",
]);

function isQuietHoursExempt(kind: string): boolean {
  return EXEMPT_FROM_QUIET_HOURS.has(kind) || kind.startsWith("ESCALATION");
}

export async function runNotificationsJob(
  startedAt: number,
  options: { now?: Date; notificationIds?: string[] } = {}
): Promise<{
  processed: number;
  failed: number;
  skipped: number;
  remaining: number;
  partial: boolean;
}> {
  const now = options.now ?? new Date();
  const quietNow = isQuietHoursIST(now);
  const istDayStart = startOfDayIST(now);

  const pending = await prisma.notificationDelivery.findMany({
    where: {
      ...(options.notificationIds ? { notificationId: { in: options.notificationIds } } : {}),
      channel: {
        in: [
          NotificationChannel.WEB_PUSH,
          NotificationChannel.EMAIL,
          NotificationChannel.WHATSAPP,
        ],
      },
      OR: [
        { status: DeliveryStatus.PENDING },
        { status: DeliveryStatus.FAILED, attempts: { lt: MAX_ATTEMPTS } },
      ],
    },
    include: {
      notification: {
        include: {
          user: {
            select: {
              id: true,
              email: true,
              isActive: true,
              notificationPref: true,
            },
          },
        },
      },
    },
    orderBy: [{ createdAt: "asc" }],
    take: BATCH_SIZE,
  });

  let emailsSentToday = await prisma.notificationDelivery.count({
    where: {
      channel: NotificationChannel.EMAIL,
      status: DeliveryStatus.SENT,
      sentAt: { gte: istDayStart },
    },
  });

  let processed = 0;
  let failed = 0;
  let skipped = 0;
  let partial = false;

  for (const delivery of pending) {
    if (Date.now() - startedAt > 40_000) {
      partial = true;
      break;
    }

    const notif = delivery.notification;
    const user = notif.user;
    const pref = user.notificationPref;

    if (!user.isActive) {
      await prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: { status: DeliveryStatus.SKIPPED, lastError: "user inactive" },
      });
      skipped++;
      continue;
    }

    // Respect citizen quiet hours (21:00–08:00 IST) except crew & escalations
    if (quietNow && pref?.quietHours !== false && !isQuietHoursExempt(notif.kind)) {
      continue;
    }

    if (delivery.channel === NotificationChannel.WEB_PUSH) {
      if (!isWebPushConfigured() || pref?.webPush === false) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { status: DeliveryStatus.SKIPPED, lastError: "web push disabled or unconfigured" },
        });
        skipped++;
        continue;
      }

      const subs = await prisma.pushSubscription.findMany({
        where: { userId: user.id },
      });
      if (subs.length === 0) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { status: DeliveryStatus.SKIPPED, lastError: "no push subscription" },
        });
        skipped++;
        continue;
      }

      let anySent = false;
      let lastErr = "";
      let allGone = true;

      for (const sub of subs) {
        const keys = sub.keys as { p256dh?: string; auth?: string } | null;
        if (!keys?.p256dh || !keys?.auth) {
          allGone = false;
          continue;
        }
        const res = await sendWebPushNotification(
          { endpoint: sub.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
          { title: notif.title, body: notif.body, link: notif.link }
        );
        if (res.ok) {
          anySent = true;
          allGone = false;
        } else {
          lastErr = res.error;
          if (res.gone) {
            await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
          } else {
            allGone = false;
          }
        }
      }

      if (anySent) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.SENT,
            attempts: delivery.attempts + 1,
            sentAt: now,
            lastError: null,
          },
        });
        processed++;
      } else {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.FAILED,
            attempts: allGone ? MAX_ATTEMPTS : delivery.attempts + 1,
            lastError: lastErr || "web push failed",
          },
        });
        failed++;
      }
      continue;
    }

    if (delivery.channel === NotificationChannel.EMAIL) {
      if (!isConfigured("RESEND_API_KEY") || !pref?.email || !user.email) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { status: DeliveryStatus.SKIPPED, lastError: "email disabled or unconfigured" },
        });
        skipped++;
        continue;
      }

      if (emailsSentToday >= EMAIL_DAILY_CAP) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { status: DeliveryStatus.SKIPPED, lastError: "daily email cap" },
        });
        skipped++;
        continue;
      }

      const res = await sendResendEmail({
        to: user.email,
        userId: user.id,
        subject: notif.title,
        body: notif.body,
        link: notif.link,
      });

      if (res.ok) {
        emailsSentToday++;
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.SENT,
            attempts: delivery.attempts + 1,
            providerMessageId: res.messageId,
            sentAt: now,
            lastError: null,
          },
        });
        processed++;
      } else {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: res.unconfigured ? DeliveryStatus.SKIPPED : DeliveryStatus.FAILED,
            attempts: res.nonRetryable ? MAX_ATTEMPTS : delivery.attempts + 1,
            lastError: res.error,
          },
        });
        if (res.unconfigured) skipped++;
        else failed++;
      }
      continue;
    }

    if (delivery.channel === NotificationChannel.WHATSAPP) {
      if (!isWhatsAppActive() || !pref?.whatsapp || !pref?.whatsappNumber) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { status: DeliveryStatus.SKIPPED, lastError: "whatsapp disabled or opted out" },
        });
        skipped++;
        continue;
      }

      const templateName =
        notif.kind === "CLAIMED_FIXED"
          ? "civicpulse_verify_request"
          : notif.kind === "CREW_ASSIGNED"
            ? "civicpulse_crew_assigned"
            : "civicpulse_issue_update";
      const base = (env.NEXTAUTH_URL || "http://localhost:3000").replace(/\/$/, "");
      const fullLink = notif.link.startsWith("http") ? notif.link : `${base}${notif.link}`;

      const res = await sendWhatsAppTemplate({
        to: pref.whatsappNumber,
        templateName,
        parameters: [notif.title, notif.body, fullLink],
        languageCode: pref.language === "kn" ? "kn" : "en",
      });

      if (res.ok) {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.SENT,
            attempts: delivery.attempts + 1,
            providerMessageId: res.messageId,
            sentAt: now,
            lastError: null,
          },
        });
        processed++;
      } else {
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: res.unconfigured ? DeliveryStatus.SKIPPED : DeliveryStatus.FAILED,
            attempts: res.nonRetryable ? MAX_ATTEMPTS : delivery.attempts + 1,
            lastError: res.error,
          },
        });
        if (res.unconfigured) skipped++;
        else failed++;
      }
    }
  }

  const remaining = await prisma.notificationDelivery.count({
    where: {
      channel: {
        in: [
          NotificationChannel.WEB_PUSH,
          NotificationChannel.EMAIL,
          NotificationChannel.WHATSAPP,
        ],
      },
      OR: [
        { status: DeliveryStatus.PENDING },
        { status: DeliveryStatus.FAILED, attempts: { lt: MAX_ATTEMPTS } },
      ],
    },
  });

  return { processed, failed, skipped, remaining, partial };
}

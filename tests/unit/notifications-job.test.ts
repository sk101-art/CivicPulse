import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DeliveryStatus, NotificationChannel } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import * as envModule from "@/lib/env";
import { runNotificationsJob, isQuietHoursIST } from "@/lib/jobs/notifications";

describe("G05: Notifications delivery job (quiet hours, daily email cap, unconfigured SKIPPED)", () => {
  let userId = "";
  let notifId = "";

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `g05-job-${Date.now()}@example.com`,
        name: "G05 Job User",
        role: "CITIZEN",
        isActive: true,
        passwordHash: "$2b$10$dummyhashdummyhashdummyhashdummyhashdummyhashdummyha",
      },
    });
    userId = user.id;

    await prisma.notificationPreference.create({
      data: {
        userId,
        webPush: true,
        email: true,
        whatsapp: false,
        quietHours: true,
      },
    });

    const notif = await prisma.notification.create({
      data: {
        userId,
        kind: "CONFIRMED",
        title: "Confirmed",
        body: "Body",
        link: "/issue/1",
        deliveries: {
          create: [
            { channel: NotificationChannel.WEB_PUSH, status: DeliveryStatus.PENDING },
            { channel: NotificationChannel.EMAIL, status: DeliveryStatus.PENDING },
            { channel: NotificationChannel.WHATSAPP, status: DeliveryStatus.PENDING },
          ],
        },
      },
    });
    notifId = notif.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (userId) {
      await prisma.notification.deleteMany({ where: { userId } });
      await prisma.notificationPreference.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
  });

  it("identifies IST quiet hours (21:00-08:00 IST) accurately", () => {
    // 22:00 IST = 16:30 UTC
    expect(isQuietHoursIST(new Date("2026-11-29T16:30:00Z"))).toBe(true);
    // 10:00 IST = 04:30 UTC
    expect(isQuietHoursIST(new Date("2026-11-29T04:30:00Z"))).toBe(false);
  });

  it("defers citizen deliveries during quiet hours and marks unconfigured channels SKIPPED during daytime", async () => {
    // Quiet hours: 22:00 IST -> leaves PENDING
    await runNotificationsJob(Date.now(), {
      now: new Date("2026-11-29T16:30:00Z"),
      notificationIds: [notifId],
    });
    const duringQuiet = await prisma.notificationDelivery.findMany({
      where: { notificationId: notifId },
    });
    expect(duringQuiet.every((d) => d.status === DeliveryStatus.PENDING)).toBe(true);

    // Daytime (10:00 IST) with no keys set -> marks SKIPPED without crashing
    vi.spyOn(envModule, "isConfigured").mockReturnValue(false);
    (envModule.env as Record<string, unknown>).WHATSAPP_ENABLED = "false";

    const dayRes = await runNotificationsJob(Date.now(), {
      now: new Date("2026-11-29T04:30:00Z"),
      notificationIds: [notifId],
    });
    expect(dayRes.skipped).toBeGreaterThanOrEqual(3);

    const afterDay = await prisma.notificationDelivery.findMany({
      where: { notificationId: notifId },
    });
    expect(afterDay.every((d) => d.status === DeliveryStatus.SKIPPED)).toBe(true);
  });

  it("enforces the 95/day IST email cap and marks excess EMAIL deliveries SKIPPED with 'daily email cap'", async () => {
    const dayNow = new Date("2026-11-29T05:00:00Z"); // 10:30 IST
    vi.spyOn(envModule, "isConfigured").mockImplementation((k) => k === "RESEND_API_KEY");
    (envModule.env as Record<string, unknown>).WHATSAPP_ENABLED = "false";

    const countSpy = vi.spyOn(prisma.notificationDelivery, "count").mockResolvedValueOnce(95);

    const extraNotif = await prisma.notification.create({
      data: {
        userId,
        kind: "CONFIRMED",
        title: "Cap Test",
        body: "Body",
        link: "/issue/1",
        deliveries: {
          create: [
            { channel: NotificationChannel.EMAIL, status: DeliveryStatus.PENDING },
          ],
        },
      },
      include: { deliveries: true },
    });

    await runNotificationsJob(Date.now(), {
      now: dayNow,
      notificationIds: [extraNotif.id],
    });
    countSpy.mockRestore();

    const updated = await prisma.notificationDelivery.findUnique({
      where: { id: extraNotif.deliveries[0].id },
    });
    expect(updated?.status).toBe(DeliveryStatus.SKIPPED);
    expect(updated?.lastError).toBe("daily email cap");
  });
});

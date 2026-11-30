import crypto from "crypto";
import {
  DeliveryStatus,
  EvidenceRole,
  NotificationChannel,
  Prisma,
  Role,
} from "@prisma/client";
import {
  renderNotificationTemplate,
  type NotificationEventKind,
} from "./templates";

export interface IssueNotificationEvent {
  issueId: string;
  kind: NotificationEventKind;
  category?: string | null;
  plannedVisit?: string | null;
  reason?: string | null;
  personnelId?: string | null;
  escalationTitle?: string | null;
  now?: Date;
}

const CITIZEN_KINDS = new Set<NotificationEventKind>([
  "CONFIRMED",
  "ASSIGNED",
  "CREW_ARRIVED",
  "IN_PROGRESS",
  "REJECTED",
  "CLAIMED_FIXED",
  "VERIFIED_FIXED",
  "DISPUTED",
  "REOPENED_IN_WARRANTY",
]);

const DESK_KINDS = new Set<NotificationEventKind>([
  "SLA_BREACHED",
  "CREW_BLOCKED",
  "DISPUTED",
  "ESCALATION_L1",
  "ESCALATION_L2",
  "ESCALATION_L3",
]);

const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Outbox emitter: writes Notification + NotificationDelivery rows inside the same
 * DB transaction as the issue state change. Never sends over the network here.
 */
export async function emitIssueEvent(
  tx: Prisma.TransactionClient,
  event: IssueNotificationEvent
): Promise<number> {
  // Partial mock transactions in legacy unit tests may omit Notification models.
  if (
    typeof tx.notification?.findMany !== "function" ||
    typeof tx.notification?.createMany !== "function"
  ) {
    return 0;
  }

  const now = event.now ?? new Date();
  const dedupeSince = new Date(now.getTime() - DEDUPE_WINDOW_MS);

  let category = event.category;
  if (!category && typeof tx.issue?.findUnique === "function") {
    const issue = await tx.issue.findUnique({
      where: { id: event.issueId },
      select: { category: true },
    });
    category = issue?.category ?? null;
  }

  const targets: Array<{ userId: string; kind: NotificationEventKind }> = [];

  if (CITIZEN_KINDS.has(event.kind) && typeof tx.report?.findMany === "function") {
    const reports = await tx.report.findMany({
      where: {
        issueId: event.issueId,
        role: { in: [EvidenceRole.REPORT, EvidenceRole.CONFIRM] },
      },
      select: { userId: true },
    });
    const citizenIds = Array.from(new Set(reports.map((r) => r.userId).filter(Boolean)));
    for (const userId of citizenIds) {
      targets.push({ userId, kind: event.kind });
    }
  }

  if (DESK_KINDS.has(event.kind) && typeof tx.user?.findMany === "function") {
    const deskUsers = await tx.user.findMany({
      where: { role: Role.AUTHORITY, isActive: true },
      select: { id: true },
    });
    for (const u of deskUsers) {
      targets.push({ userId: u.id, kind: event.kind });
    }
  }

  if (
    (event.kind === "CREW_ASSIGNED" || event.kind === "ASSIGNED") &&
    event.personnelId &&
    typeof tx.personnel?.findUnique === "function"
  ) {
    const personnel = await tx.personnel.findUnique({
      where: { id: event.personnelId },
      select: { userId: true, active: true },
    });
    if (personnel?.active && personnel.userId) {
      targets.push({ userId: personnel.userId, kind: "CREW_ASSIGNED" });
    }
  }

  if (targets.length === 0) return 0;

  // Deduplicate target list
  const uniqueTargets = Array.from(
    new Map(targets.map((t) => [`${t.userId}:${t.kind}`, t])).values()
  );

  const userIds = Array.from(new Set(uniqueTargets.map((t) => t.userId)));
  const prefs =
    typeof tx.notificationPreference?.findMany === "function"
      ? await tx.notificationPreference.findMany({
          where: { userId: { in: userIds } },
        })
      : [];
  const prefByUser = new Map(prefs.map((p) => [p.userId, p]));

  const recentRows = await tx.notification.findMany({
    where: {
      userId: { in: userIds },
      issueId: event.issueId,
      kind: { in: Array.from(new Set(uniqueTargets.map((t) => t.kind))) },
      createdAt: { gte: dedupeSince },
    },
    select: { userId: true, kind: true },
  });
  const recentKeys = new Set(recentRows.map((r) => `${r.userId}:${r.kind}`));
  const toCreate = uniqueTargets.filter((t) => !recentKeys.has(`${t.userId}:${t.kind}`));
  if (toCreate.length === 0) return 0;

  const notificationRows: Prisma.NotificationCreateManyInput[] = [];
  const deliveryRows: Prisma.NotificationDeliveryCreateManyInput[] = [];

  for (const target of toCreate) {
    const pref = prefByUser.get(target.userId);
    const rendered = renderNotificationTemplate(target.kind, {
      issueId: event.issueId,
      category,
      plannedVisit: event.plannedVisit,
      reason: event.reason,
      escalationTitle: event.escalationTitle,
      language: pref?.language ?? "en",
    });

    const notificationId = crypto.randomUUID();
    notificationRows.push({
      id: notificationId,
      userId: target.userId,
      issueId: event.issueId,
      kind: target.kind,
      title: rendered.title,
      body: rendered.body,
      link: rendered.link,
      createdAt: now,
    });

    deliveryRows.push(
      {
        notificationId,
        channel: NotificationChannel.IN_APP,
        status: DeliveryStatus.SENT,
        attempts: 1,
        sentAt: now,
      },
      {
        notificationId,
        channel: NotificationChannel.WEB_PUSH,
        status: DeliveryStatus.PENDING,
      }
    );

    if (pref?.email) {
      deliveryRows.push({
        notificationId,
        channel: NotificationChannel.EMAIL,
        status: DeliveryStatus.PENDING,
      });
    }

    if (pref?.whatsapp && pref.whatsappNumber) {
      deliveryRows.push({
        notificationId,
        channel: NotificationChannel.WHATSAPP,
        status: DeliveryStatus.PENDING,
      });
    }
  }

  await tx.notification.createMany({ data: notificationRows });
  if (
    deliveryRows.length > 0 &&
    typeof tx.notificationDelivery?.createMany === "function"
  ) {
    await tx.notificationDelivery.createMany({ data: deliveryRows });
  }

  return notificationRows.length;
}

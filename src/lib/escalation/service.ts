import "server-only";
import {
  DeliveryStatus,
  EscalationContact,
  EscalationLevel,
  NotificationChannel,
  Status,
} from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { ACTIVE_CONFIRMED_STATUSES } from "@/lib/issues/visibility";
import { emitIssueEvent } from "@/lib/notifications/emit";
import { startOfDayIST } from "@/lib/jobs/notifications";
import { EMAIL_DAILY_CAP, sendResendEmail } from "@/lib/external/email";
import { isWhatsAppActive, sendWhatsAppTemplate } from "@/lib/external/whatsapp";
import { env } from "@/lib/env";
import {
  evaluateNextEscalation,
  formatPublicEscalationLine,
} from "./policy";

const TIME_BUDGET_MS = 40_000;

export async function findContactForIssueLevel(params: {
  wardId: string | null;
  zone: string | null;
  level: EscalationLevel;
}): Promise<EscalationContact | null> {
  const { wardId, zone, level } = params;

  if (wardId) {
    const wardMatch = await prisma.escalationContact.findFirst({
      where: { wardId, level, active: true },
      orderBy: [{ isSeed: "asc" }, { createdAt: "asc" }],
    });
    if (wardMatch) return wardMatch;
  }

  if (zone) {
    const zoneMatch = await prisma.escalationContact.findFirst({
      where: { wardId: null, zone, level, active: true },
      orderBy: [{ isSeed: "asc" }, { createdAt: "asc" }],
    });
    if (zoneMatch) return zoneMatch;
  }

  return prisma.escalationContact.findFirst({
    where: { wardId: null, zone: null, level, active: true },
    orderBy: [{ isSeed: "asc" }, { createdAt: "asc" }],
  });
}

export async function runEscalationsJob(
  startedAt: number,
  options: { now?: Date } = {}
): Promise<{
  processed: number;
  skipped: number;
  failed: number;
  remaining: number;
  partial: boolean;
}> {
  const now = options.now ?? new Date();
  const issues = await prisma.issue.findMany({
    where: {
      status: { in: ACTIVE_CONFIRMED_STATUSES },
      OR: [{ slaBreached: true }, { slaDueAt: { lt: now } }],
    },
    select: {
      id: true,
      category: true,
      status: true,
      slaDueAt: true,
      slaBreached: true,
      wardId: true,
      escalations: {
        select: {
          level: true,
          triggeredAt: true,
          acknowledgedAt: true,
        },
        orderBy: { triggeredAt: "asc" },
      },
      actions: {
        select: {
          action: true,
          fromStatus: true,
          toStatus: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
    take: 200,
  });

  const wardIds = Array.from(
    new Set(issues.map((i) => i.wardId).filter((w): w is string => Boolean(w)))
  );
  const wards = wardIds.length
    ? await prisma.ward.findMany({
        where: { id: { in: wardIds } },
        select: { id: true, zoneName: true, zoneCode: true },
      })
    : [];
  const wardById = new Map(wards.map((w) => [w.id, w]));

  const istDayStart = startOfDayIST(now);
  let emailsSentToday = await prisma.notificationDelivery.count({
    where: {
      channel: NotificationChannel.EMAIL,
      status: DeliveryStatus.SENT,
      sentAt: { gte: istDayStart },
    },
  });

  let processed = 0;
  let skipped = 0;
  let failed = 0;
  let partial = false;
  let evaluatedCount = 0;

  for (const issue of issues) {
    if (Date.now() - startedAt >= TIME_BUDGET_MS) {
      partial = true;
      break;
    }
    evaluatedCount++;

    const nextLevel = evaluateNextEscalation({
      issue: {
        status: issue.status as Status,
        slaDueAt: issue.slaDueAt,
        slaBreached: issue.slaBreached,
      },
      escalations: issue.escalations,
      actions: issue.actions,
      now,
    });
    if (!nextLevel) continue;

    const ward = issue.wardId ? wardById.get(issue.wardId) : undefined;
    const contact = await findContactForIssueLevel({
      wardId: issue.wardId,
      zone: ward?.zoneName ?? ward?.zoneCode ?? null,
      level: nextLevel,
    });

    if (!contact) {
      skipped++;
      continue;
    }

    const publicLine = formatPublicEscalationLine({
      level: nextLevel,
      title: contact.title,
      triggeredAt: now,
    });
    const eventKind =
      nextLevel === EscalationLevel.L1
        ? "ESCALATION_L1"
        : nextLevel === EscalationLevel.L2
          ? "ESCALATION_L2"
          : "ESCALATION_L3";

    try {
      const { escalationId, createdNotifs } = await prisma.$transaction(async (tx) => {
        const created = await tx.escalation.create({
          data: {
            issueId: issue.id,
            level: nextLevel,
            contactId: contact.id,
            triggeredAt: now,
          },
          select: { id: true },
        });

        await tx.actionLog.create({
          data: {
            issueId: issue.id,
            actorId: "system",
            action: "ESCALATED",
            fromStatus: issue.status,
            toStatus: issue.status,
            note: publicLine,
          },
        });

        const count = await emitIssueEvent(tx, {
          issueId: issue.id,
          kind: eventKind,
          category: issue.category,
          escalationTitle: contact.title,
          now,
        });

        return { escalationId: created.id, createdNotifs: count };
      });

      let directNotified = createdNotifs > 0;
      const appOrigin = env.NEXTAUTH_URL || "https://civicpulse.in";
      const issueUrl = `${appOrigin.replace(/\/$/, "")}/issue/${issue.id}`;

      if (contact.email && emailsSentToday < EMAIL_DAILY_CAP) {
        const emailResult = await sendResendEmail({
          to: contact.email,
          userId: `esc-contact-${contact.id}`,
          subject: `[CivicPulse ${nextLevel}] ${publicLine}`,
          body: `${publicLine}\nCategory: ${issue.category}\nIssue: ${issue.id}`,
          link: issueUrl,
        });
        if (emailResult.ok) {
          emailsSentToday++;
          directNotified = true;
        }
      }

      if (contact.whatsapp && isWhatsAppActive()) {
        const waResult = await sendWhatsAppTemplate({
          to: contact.whatsapp,
          templateName: "civicpulse_escalation_alert",
          parameters: [nextLevel, contact.title, issue.id],
        });
        if (waResult.ok) {
          directNotified = true;
        }
      }

      if (directNotified) {
        await prisma.escalation.update({
          where: { id: escalationId },
          data: { notifiedAt: now },
        });
      }

      processed++;
    } catch {
      failed++;
    }
  }

  return {
    processed,
    skipped,
    failed,
    remaining: Math.max(0, issues.length - evaluatedCount),
    partial,
  };
}

export async function acknowledgeEscalation(params: {
  escalationId: string;
  actorId: string;
  note: string;
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const trimmedNote = params.note.trim();
  if (!trimmedNote) {
    throw new Error("Acknowledgement note is required.");
  }

  const existing = await prisma.escalation.findUnique({
    where: { id: params.escalationId },
    include: { issue: { select: { id: true, status: true } } },
  });
  if (!existing) {
    throw new Error("Escalation not found.");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.escalation.update({
      where: { id: existing.id },
      data: {
        acknowledgedAt: now,
        acknowledgedBy: params.actorId,
        note: trimmedNote,
      },
    });

    await tx.actionLog.create({
      data: {
        issueId: existing.issueId,
        actorId: params.actorId,
        action: "ESCALATION_ACKNOWLEDGED",
        fromStatus: existing.issue.status,
        toStatus: existing.issue.status,
        note: `Escalation ${existing.level} acknowledged: ${trimmedNote}`,
      },
    });

    return updated;
  });
}
